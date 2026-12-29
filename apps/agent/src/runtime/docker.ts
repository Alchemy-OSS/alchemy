import { runsCustomerImage } from "@alchemy/shared/custom-image";
import { isDigestPinnedImage } from "@alchemy/shared/games";
import type { GameRuntimeConfig } from "@alchemy/shared/protocol";
import { GAME_NETWORK_NAME } from "@alchemy/shared/protocol";
import { AgentError } from "../errors";
import { createLogger } from "../log";
import { exec, lastLine, lastLines, readLines, withTimeout } from "../util";
import {
	CUSTOMER_IMAGE_LABEL,
	CUSTOMER_IMAGE_LIMITS,
	type CustomerImageLimits,
	dockerFreeBytes,
	type FreeBytes,
	installCustomerImage,
	removeCustomerImage,
} from "./customer-image";
import {
	buildRunArgs,
	CONTAINER_NAME,
	configHash,
	dockerStopArgs,
	HASH_LABEL,
	NETWORK_CREATE_ARGS,
	parseDockerStats,
} from "./docker-args";
import { PULL_RATE_LIMIT_RETRY_DELAYS_MS, pullImage } from "./docker-pull";
import {
	prepareDataRoot,
	prepareExtraMounts,
	stopTimeoutSecondsOf,
} from "./mounts";
import type {
	GameHandle,
	LineSink,
	ProgressSink,
	RuntimeDriver,
	RuntimeExecOptions,
	RuntimeExecResult,
	RuntimeUsage,
} from "./types";
import { ZERO_USAGE } from "./types";

const log = createLogger("runtime:docker");

const DEFAULT_EXEC_TIMEOUT_MS = 10_000;
/** Lines of `docker run` stderr kept in the error: its cause can sit above the last line. */
const DOCKER_RUN_ERROR_LINES = 5;

/**
 * Extra seconds `docker stop` gets on top of the stop grace before the
 * agent gives up waiting for the command.
 */
const STOP_COMMAND_MARGIN_SECONDS = 20;

interface ContainerInfo {
	Config?: {
		Image?: string;
		Labels?: Record<string, string> | null;
		StdinOnce?: boolean;
	};
	State?: { Pid?: number; Running?: boolean; StartedAt?: string };
}

export interface DockerDriverOptions {
	/**
	 * Databases add-on: runs right after the game container was created
	 * (connects it to the database network). Never fails the start.
	 */
	afterCreate?: () => Promise<void>;
	/** Custom server images: other limits and disk reader (tests). */
	customerImages?: { freeBytes: FreeBytes; limits: CustomerImageLimits };
	dataDir: string;
	docker?: string;
	/**
	 * Backoff between `docker pull` attempts rate limited by Docker Hub
	 * (v5 H2); one retry per entry. Defaults to
	 * {@link PULL_RATE_LIMIT_RETRY_DELAYS_MS}.
	 */
	pullRetryDelaysMs?: readonly number[];
	/**
	 * Production (v3 H5): refuse images that are not pinned by digest
	 * (`repo@sha256:…`), so a moved tag can never change what runs.
	 */
	requireImageDigest?: boolean;
}

/**
 * Docker runtime.
 *
 * Console input: the container is created with `-i` (stdin kept open, no
 * TTY) and the agent writes commands through a long-lived
 * `docker attach --sig-proxy=false` child whose stdin is a pipe. Because the
 * container's stdin is not "once", closing/losing the attach client never
 * closes the game's stdin, so the attach client is simply re-spawned lazily on
 * the next write (and after agent restarts). Its output is discarded; console
 * output is read from `docker logs -f`, which also lets a restarted agent
 * recover recent scrollback.
 */
export class DockerDriver implements RuntimeDriver {
	readonly kind = "docker" as const;
	private readonly afterCreate: (() => Promise<void>) | null;
	private readonly customerImages: {
		freeBytes: FreeBytes;
		limits: CustomerImageLimits;
	};
	private readonly dataDir: string;
	private readonly docker: string;
	private readonly requireImageDigest: boolean;
	private readonly pullRetryDelaysMs: readonly number[];

	constructor(options: DockerDriverOptions) {
		this.afterCreate = options.afterCreate ?? null;
		this.dataDir = options.dataDir;
		this.docker = options.docker ?? "docker";
		this.customerImages = options.customerImages ?? {
			freeBytes: dockerFreeBytes((args) => this.run(args)),
			limits: CUSTOMER_IMAGE_LIMITS,
		};
		this.pullRetryDelaysMs =
			options.pullRetryDelaysMs ?? PULL_RATE_LIMIT_RETRY_DELAYS_MS;
		this.requireImageDigest = options.requireImageDigest ?? false;
	}

	private run(args: string[], timeoutMs = 120_000, signal?: AbortSignal) {
		return exec([this.docker, ...args], { signal, timeoutMs });
	}

	private async inspect(): Promise<ContainerInfo | null> {
		const result = await this.run([
			"inspect",
			"--type",
			"container",
			"--format",
			"{{json .}}",
			CONTAINER_NAME,
		]);
		if (result.code !== 0) {
			return null;
		}
		try {
			return JSON.parse(result.stdout) as ContainerInfo;
		} catch {
			return null;
		}
	}

	/** Whether `image` is complete in the local image store. */
	private async hasImage(image: string): Promise<boolean> {
		return (await this.run(["image", "inspect", image])).code === 0;
	}

	async install(
		config: GameRuntimeConfig,
		onProgress: ProgressSink,
		signal: AbortSignal
	): Promise<void> {
		if (runsCustomerImage(config)) {
			await installCustomerImage(config, {
				...this.customerImages,
				docker: this.docker,
				onProgress,
				retryDelaysMs: this.pullRetryDelaysMs,
				run: (args) => this.run(args),
				signal,
			});
			return;
		}
		const pinned = isDigestPinnedImage(config.image);
		if (this.requireImageDigest && !pinned) {
			throw new AgentError(
				"invalid_params",
				`Refusing image "${config.image}": production agents only run images pinned by digest (repo@sha256:...)`
			);
		}
		// v5 H2: a digest names the content, so a pinned image already on disk
		// (baked into the golden snapshot, or pre-pulled by cloud-init) is
		// exactly what a pull would fetch: start without the registry round trip.
		if (pinned && (await this.hasImage(config.image))) {
			log.info("image already present; not pulling", { image: config.image });
			onProgress("Image ready", 1);
			return;
		}
		onProgress(`Pulling ${config.image}`, 0);
		const outcome = await pullImage(
			this.docker,
			config.image,
			onProgress,
			signal,
			this.pullRetryDelaysMs
		);
		if (outcome.code !== 0) {
			// Registry hiccup: a locally cached copy is only used when it is
			// provably the same content (a digest reference), or outside
			// production. A cached tag may be a different image (v3 H5).
			const cacheUsable = pinned || !this.requireImageDigest;
			if (!(cacheUsable && (await this.hasImage(config.image)))) {
				const detail = lastLine(outcome.errors) || `exit ${outcome.code}`;
				throw new AgentError(
					"internal",
					outcome.rateLimited
						? `docker pull failed: Docker Hub rate limit reached after ${outcome.attempts} attempts (${detail})`
						: `docker pull failed: ${detail}`
				);
			}
			log.warn("pull failed, using cached image", { image: config.image });
		}
		onProgress("Image ready", 1);
	}

	async hostPid(): Promise<number | null> {
		const pid = (await this.inspect())?.State?.Pid;
		return typeof pid === "number" && pid > 0 ? pid : null;
	}

	/**
	 * Create and start the container. `docker run -d -i` (unlike
	 * `docker create -i`) leaves StdinOnce=false, so the game's stdin stays open
	 * across attach clients and container restarts.
	 */
	private async createAndStart(
		config: GameRuntimeConfig,
		hash: string
	): Promise<void> {
		await prepareDataRoot(config, this.dataDir);
		// Before anything is created: a bad or linked mount source refuses
		// the start.
		await prepareExtraMounts(config, this.dataDir);
		await this.ensureNetwork();
		const args = buildRunArgs(config, { dataDir: this.dataDir, hash });
		const result = await this.run(args);
		if (result.code !== 0) {
			throw new AgentError(
				"internal",
				`docker run failed: ${lastLines(result.stderr, DOCKER_RUN_ERROR_LINES)}`
			);
		}
		await this.afterCreate?.().catch((error) =>
			log.warn("after-create hook failed", error)
		);
	}

	/** Create the game network when it is missing (idempotent). */
	private async ensureNetwork(): Promise<void> {
		const existing = await this.run(
			["network", "inspect", "--format", "{{.Name}}", GAME_NETWORK_NAME],
			30_000
		);
		if (existing.code === 0) {
			return;
		}
		const created = await this.run([...NETWORK_CREATE_ARGS], 30_000);
		// Another start may have created it concurrently.
		if (created.code !== 0 && !created.stderr.includes("already exists")) {
			throw new AgentError(
				"internal",
				`docker network create failed: ${lastLine(created.stderr)}`
			);
		}
		log.info("created the game network", { network: GAME_NETWORK_NAME });
	}

	async attach(
		config: GameRuntimeConfig,
		onLine: LineSink
	): Promise<GameHandle | null> {
		const info = await this.inspect();
		if (!info?.State?.Running) {
			return null;
		}
		log.info("re-attaching to running container");
		return this.handle(onLine, ["--tail", "300"], stopTimeoutSecondsOf(config));
	}

	async launch(
		config: GameRuntimeConfig,
		onLine: LineSink
	): Promise<GameHandle> {
		const hash = configHash(config, this.dataDir);
		const info = await this.inspect();
		const reusable =
			info !== null &&
			info.Config?.Labels?.[HASH_LABEL] === hash &&
			info.Config?.StdinOnce !== true;
		if (reusable) {
			// The mount sources may have been deleted or replaced by a link
			// since the container was created.
			await prepareExtraMounts(config, this.dataDir);
			const started = await this.run(["start", CONTAINER_NAME]);
			if (started.code !== 0) {
				throw new AgentError(
					"internal",
					`docker start failed: ${lastLine(started.stderr)}`
				);
			}
		} else {
			if (info) {
				log.info("config changed, recreating container");
				await this.remove();
				await this.removeOldCustomerImage(info, config);
			}
			await this.createAndStart(config, hash);
		}
		const after = await this.inspect();
		const since = after?.State?.StartedAt;
		return this.handle(
			onLine,
			since
				? ["--since", since]
				: ["--since", String(Math.floor(Date.now() / 1000) - 2)],
			stopTimeoutSecondsOf(config)
		);
	}

	/**
	 * A customer may change the image often: the one of the container just
	 * removed is deleted, so old images do not fill the disk.
	 */
	private async removeOldCustomerImage(
		old: ContainerInfo,
		config: GameRuntimeConfig
	): Promise<void> {
		const image = old.Config?.Image;
		const theirs = old.Config?.Labels?.[CUSTOMER_IMAGE_LABEL] === "true";
		if (theirs && image && image !== config.image) {
			await removeCustomerImage((args) => this.run(args), image);
		}
	}

	private handle(
		onLine: LineSink,
		logArgs: string[],
		stopTimeoutSeconds: number
	): GameHandle {
		const sink: LineSink = onLine;
		const logs = Bun.spawn(
			[this.docker, "logs", "--follow", ...logArgs, CONTAINER_NAME],
			{ stderr: "pipe", stdin: "ignore", stdout: "pipe" }
		);
		const streams = Promise.all([
			readLines(logs.stdout, sink),
			readLines(logs.stderr, sink),
		]);
		const waiter = Bun.spawn([this.docker, "wait", CONTAINER_NAME], {
			stderr: "ignore",
			stdin: "ignore",
			stdout: "pipe",
		});
		let stdinProc: Bun.Subprocess<"pipe", "ignore", "ignore"> | null = null;
		let done = false;
		const exited = (async () => {
			const out = await new Response(waiter.stdout).text();
			const waitCode = await waiter.exited;
			const parsed = Number.parseInt(out.trim(), 10);
			await withTimeout(streams, 2000);
			logs.kill("SIGKILL");
			// docker attach ignores SIGTERM while the stream is open.
			(stdinProc as Bun.Subprocess | null)?.kill("SIGKILL");
			done = true;
			if (waitCode !== 0 || Number.isNaN(parsed)) {
				return null;
			}
			return parsed;
		})();

		const ensureStdin = () => {
			if (stdinProc && stdinProc.exitCode === null && !stdinProc.killed) {
				return stdinProc;
			}
			stdinProc = Bun.spawn(
				[this.docker, "attach", "--sig-proxy=false", CONTAINER_NAME],
				{ stderr: "ignore", stdin: "pipe", stdout: "ignore" }
			);
			return stdinProc;
		};

		return {
			exited,
			kill: async () => {
				await this.run(["kill", CONTAINER_NAME], 30_000);
				await withTimeout(exited, 10_000);
			},
			pid: null,
			terminate: async (graceSeconds?: number) => {
				// `docker stop` sends SIGTERM, waits this long, then kills.
				const seconds = graceSeconds ?? stopTimeoutSeconds;
				await this.run(
					dockerStopArgs(seconds),
					Math.max(60_000, (seconds + STOP_COMMAND_MARGIN_SECONDS) * 1000)
				);
				await withTimeout(exited, 10_000);
			},
			write: async (line: string) => {
				if (done) {
					throw new AgentError("not_running", "Container is not running");
				}
				const proc = ensureStdin();
				try {
					proc.stdin.write(`${line}\n`);
					await proc.stdin.flush();
				} catch (error) {
					stdinProc = null;
					throw new AgentError(
						"internal",
						`Could not write to the container: ${String(error)}`,
						{ cause: error }
					);
				}
			},
		};
	}

	async exec(
		args: string[],
		options: RuntimeExecOptions = {}
	): Promise<RuntimeExecResult> {
		if (args.length === 0) {
			throw new AgentError("invalid_params", "Nothing to execute");
		}
		const info = await this.inspect();
		if (!info?.State?.Running) {
			throw new AgentError("not_running", "The game container is not running");
		}
		const result = await this.run(
			["exec", CONTAINER_NAME, ...args],
			options.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS
		);
		if (result.timedOut) {
			throw new AgentError("timeout", `${args[0]} timed out in the container`);
		}
		return { code: result.code, stderr: result.stderr, stdout: result.stdout };
	}

	async remove(): Promise<void> {
		// `--volumes`: an image may declare a volume of its own (a customer's
		// may do so for /tmp). Docker makes a new one, with the image's files
		// in it, for every container, and nothing else would ever delete it.
		const result = await this.run(
			["rm", "--force", "--volumes", CONTAINER_NAME],
			60_000
		);
		if (result.code !== 0 && !result.stderr.includes("No such container")) {
			log.warn("docker rm failed", { stderr: lastLine(result.stderr) });
		}
	}

	async usage(handle: GameHandle | null): Promise<RuntimeUsage> {
		if (!handle) {
			return ZERO_USAGE;
		}
		const result = await this.run(
			["stats", "--no-stream", "--format", "{{json .}}", CONTAINER_NAME],
			15_000
		);
		if (result.code !== 0) {
			return ZERO_USAGE;
		}
		return parseDockerStats(result.stdout.trim().split("\n")[0] ?? "");
	}
}
