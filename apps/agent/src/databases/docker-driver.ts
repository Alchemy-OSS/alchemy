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
import {
	DATABASE_NETWORK_BRIDGE_INTERFACE,
	DATABASE_NETWORK_NAME,
	type DatabaseEngineId,
} from "@alchemy/shared/databases";
import {
	DEFAULT_CONTAINER_CAP_ADD,
	isDigestPinnedImage,
} from "@alchemy/shared/games";

import { AgentError, isErrno } from "../errors";
import { createLogger } from "../log";
import { CONTAINER_NAME as GAME_CONTAINER_NAME } from "../runtime/docker";
import { lastLine, sleep } from "../util";
import type { DatabaseDriver } from "./driver";
import {
	type DatabaseEngine,
	type EngineDatabase,
	type EngineStep,
	SECRETS_MOUNT,
	scrubSecrets,
} from "./engine";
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

export interface DatabaseCommandOptions {
	/** Text sent on standard input. */
	stdin?: string;
	/** Host file sent on standard input. */
	stdinFile?: string;
	/** Host file that receives standard output. */
	stdoutFile?: string;
	timeoutMs?: number;
}

export interface DatabaseCommandResult {
	code: number;
	stderr: string;
	stdout: string;
}

/** Runs a command without a shell. Injected in tests. */
export type DatabaseCommandRunner = (
	args: string[],
	options?: DatabaseCommandOptions
) => Promise<DatabaseCommandResult>;

const DEFAULT_TIMEOUT_MS = 120_000;
const PULL_TIMEOUT_MS = 10 * 60_000;
const TRANSFER_TIMEOUT_MS = 60 * 60_000;
/** Seconds an engine gets to write its data out before it is killed. */
const STOP_GRACE_SECONDS = "60";
export const HEALTH_CHECK_ATTEMPTS = 60;
export const HEALTH_CHECK_DELAY_MS = 2000;
/** `--pids-limit` of an engine container. */
const ENGINE_PIDS_LIMIT = "512";
/**
 * Chain of the host rules `alchemy-egress` installs
 * (`packages/infra/src/cloud-init.ts`): traffic from a container bridge to
 * the VM itself is dropped unless it answers a connection the VM opened.
 */
export const HOST_CHAIN = "ALCHEMY-HOST";
const ALREADY_CONNECTED = /already exists|already connected/i;
const NO_SUCH = /No such (container|object)/i;

/** Run a command (argument array, no shell), feeding and collecting files. */
export const runDatabaseCommand: DatabaseCommandRunner = async (
	args,
	options = {}
) => {
	let stdin: "ignore" | Buffer | ReturnType<typeof Bun.file> = "ignore";
	if (options.stdin !== undefined) {
		stdin = Buffer.from(options.stdin, "utf8");
	} else if (options.stdinFile) {
		stdin = Bun.file(options.stdinFile);
	}
	const proc = Bun.spawn(args, {
		stderr: "pipe",
		stdin,
		stdout: options.stdoutFile ? Bun.file(options.stdoutFile) : "pipe",
	});
	const timer = setTimeout(
		() => proc.kill("SIGKILL"),
		options.timeoutMs ?? DEFAULT_TIMEOUT_MS
	);
	try {
		const [stdout, stderr, code] = await Promise.all([
			proc.stdout instanceof ReadableStream
				? new Response(proc.stdout).text()
				: Promise.resolve(""),
			new Response(proc.stderr).text(),
			proc.exited,
		]);
		return { code, stderr, stdout };
	} finally {
		clearTimeout(timer);
	}
};

/** `docker network create` arguments of the internal database network. */
export const DATABASE_NETWORK_CREATE_ARGS = [
	"network",
	"create",
	"--driver",
	"bridge",
	"--internal",
	"--opt",
	`com.docker.network.bridge.name=${DATABASE_NETWORK_BRIDGE_INTERFACE}`,
	"--label",
	"alchemy.managed=true",
	DATABASE_NETWORK_NAME,
] as const;

/** Match part of the host rule that guards the database bridge. */
export const HOST_RULE_MATCH = [
	"INPUT",
	"-i",
	DATABASE_NETWORK_BRIDGE_INTERFACE,
	"-j",
	HOST_CHAIN,
] as const;

/**
 * The full `docker run` argument list of an engine container: no
 * capabilities beyond what the image's entrypoint needs to hand the data
 * folder to its own user, no privilege gain, bounded pids and memory, only
 * the internal database network, and no published port.
 */
export function buildEngineRunArgs(
	engine: DatabaseEngine,
	options: {
		dataDir: string;
		image: string;
		memoryMb: number;
		secretsDir: string;
	}
): string[] {
	const args = [
		"run",
		"--detach",
		"--name",
		engine.containerName,
		"--label",
		"alchemy.managed=true",
		"--label",
		`alchemy.database-engine=${engine.id}`,
		"--restart",
		"no",
		"--stop-timeout",
		STOP_GRACE_SECONDS,
		"--log-driver",
		"json-file",
		"--log-opt",
		"max-size=10m",
		"--log-opt",
		"max-file=2",
		"--cap-drop",
		"ALL",
	];
	for (const capability of DEFAULT_CONTAINER_CAP_ADD) {
		args.push("--cap-add", capability);
	}
	args.push(
		"--security-opt",
		"no-new-privileges:true",
		"--pids-limit",
		ENGINE_PIDS_LIMIT,
		"--network",
		DATABASE_NETWORK_NAME,
		"--memory",
		`${options.memoryMb}m`,
		"--memory-swap",
		`${options.memoryMb}m`,
		"--volume",
		`${options.dataDir}:${engine.dataMount}`,
		"--volume",
		`${options.secretsDir}:${SECRETS_MOUNT}:ro`
	);
	for (const [key, value] of Object.entries(engine.env())) {
		args.push("--env", `${key}=${value}`);
	}
	args.push(options.image, ...engine.commandArgs());
	return args;
}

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

	/**
	 * The internal network and the host rule that guards its bridge. An
	 * engine never starts without the rule: without it the game container
	 * could reach services of the VM itself over the new bridge.
	 */
	private async ensureNetwork(): Promise<void> {
		const existing = await this.dockerRun([
			"network",
			"inspect",
			"--format",
			"{{.Name}}",
			DATABASE_NETWORK_NAME,
		]);
		if (existing.code !== 0) {
			const created = await this.dockerRun([...DATABASE_NETWORK_CREATE_ARGS]);
			if (created.code !== 0 && !ALREADY_CONNECTED.test(created.stderr)) {
				throw new AgentError(
					"internal",
					`docker network create failed: ${lastLine(created.stderr)}`
				);
			}
			log.info("created the database network", {
				network: DATABASE_NETWORK_NAME,
			});
		}
		const iptables = this.options.iptables ?? "iptables";
		if (!(await this.ensureHostRule(iptables))) {
			throw new AgentError(
				"internal",
				"The host rule for the database network could not be installed; the engine was not started"
			);
		}
		// Like alchemy-egress: IPv6 rules are best effort (the network has no IPv6).
		const ip6tables = this.options.ip6tables ?? "ip6tables";
		await this.ensureHostRule(ip6tables).catch(() => false);
	}

	private async ensureHostRule(binary: string): Promise<boolean> {
		const check = await this.run([binary, "-w", "-C", ...HOST_RULE_MATCH]);
		if (check.code === 0) {
			return true;
		}
		const insert = await this.run([
			binary,
			"-w",
			"-I",
			HOST_RULE_MATCH[0],
			"1",
			...HOST_RULE_MATCH.slice(1),
		]);
		return insert.code === 0;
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
		await this.ensureNetwork();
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
		try {
			const result = await this.dockerRun([
				"network",
				"connect",
				DATABASE_NETWORK_NAME,
				GAME_CONTAINER_NAME,
			]);
			if (
				result.code !== 0 &&
				!ALREADY_CONNECTED.test(result.stderr) &&
				!NO_SUCH.test(result.stderr)
			) {
				log.warn("could not connect the game to the database network", {
					error: lastLine(result.stderr),
				});
			}
		} catch (error) {
			log.warn("could not connect the game to the database network", error);
		}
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
