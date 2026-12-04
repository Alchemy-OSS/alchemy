import { randomBytes } from "node:crypto";
import {
	chmod,
	copyFile,
	mkdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseEngineId } from "@alchemy/shared/databases";
import { isDigestPinnedImage } from "@alchemy/shared/games";

import { AgentError, isErrno } from "../errors";
import { createLogger } from "../log";
import { lastLine, sleep } from "../util";
import {
	type DatabaseCommandOptions,
	type DatabaseCommandResult,
	type DatabaseCommandRunner,
	DEFAULT_TIMEOUT_MS,
	NO_SUCH,
	runDatabaseCommand,
} from "./docker-command";
import {
	attachGameToDatabaseNetwork,
	type DatabaseNetworkTools,
	ensureDatabaseNetwork,
} from "./docker-network";
import type { DatabaseDriver } from "./driver";
import {
	type DatabaseEngine,
	type EngineDatabase,
	type EngineStep,
	scrubSecrets,
} from "./engine";
import { buildEngineRunArgs, STOP_GRACE_SECONDS } from "./engine-run-args";
import { DATABASE_IMAGES } from "./images";
import { mariadbEngine } from "./mariadb";
import { postgresEngine } from "./postgres";
import { redisEngine } from "./redis";

const log = createLogger("databases:docker");

export const DATABASE_ENGINE_DEFINITIONS: Record<
	DatabaseEngineId,
	DatabaseEngine
> = {
	mysql: mariadbEngine,
	postgres: postgresEngine,
	redis: redisEngine,
};

const PULL_TIMEOUT_MS = 10 * 60_000;
const TRANSFER_TIMEOUT_MS = 60 * 60_000;
export const HEALTH_CHECK_ATTEMPTS = 60;
export const HEALTH_CHECK_DELAY_MS = 2000;

export interface DockerDatabaseDriverOptions {
	docker?: string;
	/** Delay between health checks (default {@link HEALTH_CHECK_DELAY_MS}). */
	healthDelayMs?: number;
	/** Engine images (default {@link DATABASE_IMAGES}). Injected in tests. */
	images?: Record<DatabaseEngineId, string>;
	ip6tables?: string;
	iptables?: string;
	/** Root only folder on the data volume that holds engine data and secrets. */
	rootDir: string;
	run?: DatabaseCommandRunner;
	sleep?: (ms: number) => Promise<void>;
}

/**
 * Runs engines as Docker containers beside the game, on the internal
 * database network. Nothing is published on the VM.
 */
export class DockerDatabaseDriver implements DatabaseDriver {
	readonly simulated = false;
	private readonly docker: string;
	private readonly images: Record<DatabaseEngineId, string>;
	private readonly options: DockerDatabaseDriverOptions;
	private readonly run: DatabaseCommandRunner;
	private readonly wait: (ms: number) => Promise<void>;

	constructor(options: DockerDatabaseDriverOptions) {
		this.options = options;
		this.docker = options.docker ?? "docker";
		this.images = options.images ?? DATABASE_IMAGES;
		this.run = options.run ?? runDatabaseCommand;
		this.wait = options.sleep ?? sleep;
	}

	private engineDir(engine: DatabaseEngineId): string {
		return join(this.options.rootDir, engine);
	}

	private dataDir(engine: DatabaseEngineId): string {
		return join(this.engineDir(engine), "data");
	}

	private secretsDir(engine: DatabaseEngineId): string {
		return join(this.engineDir(engine), "secrets");
	}

	/** The engine's pinned image; refuses before any command when it is not pinned. */
	private pinnedImage(engine: DatabaseEngineId): string {
		const image = this.images[engine];
		if (!isDigestPinnedImage(image)) {
			throw new AgentError(
				"unsupported",
				`The ${engine} engine is not available: its image is not pinned by digest`
			);
		}
		return image;
	}

	private async dockerRun(
		args: string[],
		options?: DatabaseCommandOptions
	): Promise<DatabaseCommandResult> {
		return await this.run([this.docker, ...args], options);
	}

	private networkTools(): DatabaseNetworkTools {
		return {
			docker: this.docker,
			ip6tables: this.options.ip6tables ?? "ip6tables",
			iptables: this.options.iptables ?? "iptables",
			run: this.run,
		};
	}

	private async containerState(
		engine: DatabaseEngine
	): Promise<"missing" | "running" | "stopped"> {
		const result = await this.dockerRun([
			"inspect",
			"--type",
			"container",
			"--format",
			"{{.State.Running}}",
			engine.containerName,
		]);
		if (result.code !== 0) {
			return "missing";
		}
		return result.stdout.trim() === "true" ? "running" : "stopped";
	}

	/**
	 * The engine admin password: made here on the VM the first time, kept in
	 * a root only file on the data volume, never sent anywhere.
	 */
	private async adminPassword(engine: DatabaseEngineId): Promise<string> {
		const file = join(this.engineDir(engine), "admin-password");
		try {
			const existing = (await readFile(file, "utf8")).trim();
			if (existing) {
				return existing;
			}
		} catch (error) {
			if (!isErrno(error, "ENOENT")) {
				throw error;
			}
		}
		const password = randomBytes(32).toString("base64url");
		await writeFile(file, password, { mode: 0o600 });
		await chmod(file, 0o600);
		return password;
	}

	private async writeSecret(
		engine: DatabaseEngineId,
		file: { content: string; mode: number; name: string }
	): Promise<void> {
		const path = join(this.secretsDir(engine), file.name);
		await writeFile(path, file.content, { mode: file.mode });
		await chmod(path, file.mode);
	}

	/** Folders and secret files of an engine (idempotent). */
	private async prepareFiles(
		engine: DatabaseEngine,
		context: {
			database: (EngineDatabase & { password: string }) | null;
			memoryMb: number;
		}
	): Promise<void> {
		// Only root may enter the folder that holds every engine's files.
		await mkdir(this.options.rootDir, { mode: 0o700, recursive: true });
		await chmod(this.options.rootDir, 0o700);
		await mkdir(this.dataDir(engine.id), { recursive: true });
		await mkdir(this.secretsDir(engine.id), { recursive: true });
		const adminPassword = await this.adminPassword(engine.id);
		for (const file of engine.secretFiles({ ...context, adminPassword })) {
			await this.writeSecret(engine.id, file);
		}
	}

	private async pull(image: string): Promise<void> {
		const local = await this.dockerRun(["image", "inspect", image]);
		if (local.code === 0) {
			return;
		}
		const pulled = await this.dockerRun(["pull", image], {
			timeoutMs: PULL_TIMEOUT_MS,
		});
		if (pulled.code !== 0) {
			throw new AgentError(
				"internal",
				`Could not pull the engine image: ${lastLine(pulled.stderr)}`
			);
		}
	}

	private async waitHealthy(engine: DatabaseEngine): Promise<void> {
		const command = engine.healthCheck();
		for (let attempt = 0; attempt < HEALTH_CHECK_ATTEMPTS; attempt += 1) {
			const result = await this.dockerRun([
				"exec",
				engine.containerName,
				...command,
			]);
			if (result.code === 0) {
				return;
			}
			await this.wait(this.options.healthDelayMs ?? HEALTH_CHECK_DELAY_MS);
		}
		throw new AgentError(
			"internal",
			`The ${engine.id} engine did not become ready in time`
		);
	}

	/** Make sure the engine container runs and answers. */
	private async ensureRunning(
		engine: DatabaseEngine,
		context: {
			database: (EngineDatabase & { password: string }) | null;
			memoryMb: number;
		}
	): Promise<void> {
		// Checked first: an engine without a pinned image runs no command at all.
		const image = this.pinnedImage(engine.id);
		const state = await this.containerState(engine);
		if (state === "running") {
			return;
		}
		await this.prepareFiles(engine, context);
		await ensureDatabaseNetwork(this.networkTools());
		if (state === "stopped") {
			await this.startContainer(engine);
			return;
		}
		await this.pull(image);
		const created = await this.dockerRun(
			buildEngineRunArgs(engine, {
				dataDir: this.dataDir(engine.id),
				image,
				memoryMb: context.memoryMb,
				secretsDir: this.secretsDir(engine.id),
			})
		);
		if (created.code !== 0) {
			throw new AgentError(
				"internal",
				`docker run failed: ${lastLine(created.stderr)}`
			);
		}
		log.info("engine started", { engine: engine.id });
		await this.waitHealthy(engine);
	}

	private async startContainer(engine: DatabaseEngine): Promise<void> {
		const started = await this.dockerRun(["start", engine.containerName]);
		if (started.code !== 0) {
			throw new AgentError(
				"internal",
				`docker start failed: ${lastLine(started.stderr)}`
			);
		}
		await this.waitHealthy(engine);
	}

	private async stopContainer(engine: DatabaseEngine): Promise<void> {
		const stopped = await this.dockerRun(
			["stop", "-t", STOP_GRACE_SECONDS, engine.containerName],
			{ timeoutMs: DEFAULT_TIMEOUT_MS }
		);
		if (stopped.code !== 0 && !NO_SUCH.test(stopped.stderr)) {
			throw new AgentError(
				"internal",
				`docker stop failed: ${lastLine(stopped.stderr)}`
			);
		}
	}

	private async execStep(
		engine: DatabaseEngine,
		step: Extract<EngineStep, { kind: "exec" }>,
		secrets: readonly string[]
	): Promise<void> {
		const args = ["exec"];
		if (step.stdin !== undefined || step.stdinFile) {
			args.push("--interactive");
		}
		if (step.envFile) {
			args.push("--env-file", join(this.secretsDir(engine.id), step.envFile));
		}
		args.push(engine.containerName, ...step.args);
		const result = await this.dockerRun(args, {
			stdin: step.stdin,
			stdinFile: step.stdinFile,
			stdoutFile: step.stdoutFile,
			timeoutMs:
				step.stdinFile || step.stdoutFile ? TRANSFER_TIMEOUT_MS : undefined,
		});
		if (result.code !== 0) {
			// The engine may quote the failed statement: never pass a password on.
			const detail = scrubSecrets(
				lastLine(result.stderr) || `exit ${result.code}`,
				secrets
			);
			throw new AgentError(
				"internal",
				`${engine.id}: ${step.label} failed: ${detail}`
			);
		}
	}

	private async runSteps(
		engine: DatabaseEngine,
		steps: EngineStep[],
		secrets: readonly string[]
	): Promise<void> {
		for (const step of steps) {
			switch (step.kind) {
				case "exec":
					await this.execStep(engine, step, secrets);
					break;
				case "secret":
					await this.writeSecret(engine.id, step);
					break;
				case "dropSecret":
					await rm(join(this.secretsDir(engine.id), step.name), {
						force: true,
					});
					break;
				case "dataIn":
					await copyFile(step.from, join(this.dataDir(engine.id), step.name));
					break;
				case "dataOut": {
					const source = join(this.dataDir(engine.id), step.name);
					await copyFile(source, step.to);
					await rm(source, { force: true });
					break;
				}
				case "restart":
					await this.stopContainer(engine);
					await this.startContainer(engine);
					break;
				case "start":
					await this.startContainer(engine);
					break;
				case "stop":
					await this.stopContainer(engine);
					break;
				default:
					break;
			}
		}
	}

	async attachGame(): Promise<void> {
		await attachGameToDatabaseNetwork(this.networkTools());
	}

	async createDatabase(
		engineId: DatabaseEngineId,
		database: EngineDatabase & { password: string },
		context: { memoryMb: number }
	): Promise<void> {
		const engine = DATABASE_ENGINE_DEFINITIONS[engineId];
		await this.ensureRunning(engine, { ...context, database });
		await this.runSteps(engine, engine.createDatabase(database, context), [
			database.password,
		]);
		await this.attachGame();
	}

	async dropDatabase(
		engineId: DatabaseEngineId,
		database: EngineDatabase
	): Promise<void> {
		const engine = DATABASE_ENGINE_DEFINITIONS[engineId];
		await this.runSteps(engine, engine.dropDatabase(database), []);
	}

	async dump(
		engineId: DatabaseEngineId,
		database: EngineDatabase,
		file: string
	): Promise<void> {
		const engine = DATABASE_ENGINE_DEFINITIONS[engineId];
		await this.runSteps(engine, engine.dump(database, file), []);
		await chmod(file, 0o600).catch(() => undefined);
	}

	async removeEngine(engineId: DatabaseEngineId): Promise<void> {
		const engine = DATABASE_ENGINE_DEFINITIONS[engineId];
		const removed = await this.dockerRun([
			"rm",
			"--force",
			"--volumes",
			engine.containerName,
		]);
		if (removed.code !== 0 && !NO_SUCH.test(removed.stderr)) {
			throw new AgentError(
				"internal",
				`docker rm failed: ${lastLine(removed.stderr)}`
			);
		}
		await rm(this.engineDir(engineId), { force: true, recursive: true });
		log.info("engine removed", { engine: engineId });
	}

	async restore(
		engineId: DatabaseEngineId,
		database: EngineDatabase,
		file: string
	): Promise<void> {
		const engine = DATABASE_ENGINE_DEFINITIONS[engineId];
		const tempPassword = randomBytes(24).toString("base64url");
		const plan = engine.restore(database, file, tempPassword);
		try {
			await this.runSteps(engine, plan.steps, [tempPassword]);
		} finally {
			for (const step of plan.cleanup) {
				await this.runSteps(engine, [step], [tempPassword]).catch((error) =>
					log.warn("cleanup after a dump load failed", error)
				);
			}
		}
	}

	async setPassword(
		engineId: DatabaseEngineId,
		database: EngineDatabase & { password: string },
		context: { memoryMb: number }
	): Promise<void> {
		const engine = DATABASE_ENGINE_DEFINITIONS[engineId];
		await this.runSteps(engine, engine.setPassword(database, context), [
			database.password,
		]);
	}

	async startEngine(
		engineId: DatabaseEngineId,
		context: { memoryMb: number }
	): Promise<void> {
		const engine = DATABASE_ENGINE_DEFINITIONS[engineId];
		await this.ensureRunning(engine, { ...context, database: null });
		await this.attachGame();
	}

	async stopEngine(engineId: DatabaseEngineId): Promise<void> {
		await this.stopContainer(DATABASE_ENGINE_DEFINITIONS[engineId]);
	}
}
