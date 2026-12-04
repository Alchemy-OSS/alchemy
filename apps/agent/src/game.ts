import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { CrashReport } from "@alchemy/shared/crashes";
import { getGame } from "@alchemy/shared/games";
import type {
	AgentEvent,
	GameRuntimeConfig,
	PowerState,
} from "@alchemy/shared/protocol";
import { ConsoleBuffer } from "./console";
import { CrashLoop, crashLoopLine } from "./crash-loop";
import { AgentError } from "./errors";
import {
	EULA_NOT_ACCEPTED_REASON,
	eulaAcceptedInEnv,
	eulaConsoleHint,
	exitedForEula,
	isEulaRefusalLine,
	runtimeEula,
} from "./eula";
import {
	loadPersistedState,
	persistState,
	removePidFile,
	writePidFile,
} from "./game-files";
import { createLogger } from "./log";
import { sanitizeCommand } from "./runtime/env";
import { stopTimeoutSecondsOf } from "./runtime/mounts";
import type { GameHandle, RuntimeDriver, RuntimeUsage } from "./runtime/types";
import { StartedByQuery } from "./started-by-query";
import { Mutex, withTimeout } from "./util";

const log = createLogger("game");

export const STOP_COMMAND_TIMEOUT_MS = 30_000;
/**
 * How much longer than the stop grace the agent waits for the exit after
 * SIGTERM before it kills (the runtime needs a moment to report the exit).
 */
export const TERMINATE_MARGIN_MS = 5000;
/**
 * The stop command wait and the stop grace together stay below this, so a
 * whole stop fits the control plane's `host.prepareShutdown` timeout
 * (`PREPARE_SHUTDOWN_TIMEOUT_MS`, 180 s) with room for the kill.
 */
export const STOP_BUDGET_MS = 160_000;

/** Wait for the stop command, cut short when the stop grace is long. */
export function stopCommandWaitMs(
	stopCommandTimeoutMs: number,
	graceSeconds: number
): number {
	return Math.min(
		stopCommandTimeoutMs,
		Math.max(0, STOP_BUDGET_MS - graceSeconds * 1000)
	);
}
export const STARTED_FALLBACK_MS = 5 * 60 * 1000;
const CRASH_RESTART_DELAY_MS = 5000;

type StateEvent = Extract<AgentEvent, { event: "state" }>;

export interface GameManagerOptions {
	/**
	 * v7 P1 (feature `crash-report`): the crash report attached to the
	 * `state` event on each transition to `crashed`. Must resolve (null when
	 * there is none) within a bounded time; later state events wait for it
	 * so the order is kept.
	 */
	crashReport?: () => Promise<CrashReport | null>;
	dataDir: string;
	driver: RuntimeDriver;
	emit: (event: AgentEvent) => void;
	/** Called whenever the runtime config is replaced (persisted, welcome, config.apply). */
	onConfig?: (config: GameRuntimeConfig | null) => void;
	/**
	 * v5 e2e seam (`AGENT_E2E_PID_FILE`): write the game's host pid here
	 * while it runs, so a test can kill it to simulate a crash.
	 */
	pidFile?: string | null;
	stateDir: string;
	/** Overrides for tests. */
	timings?: Partial<{
		crashRestartDelayMs: number;
		startedFallbackMs: number;
		stopCommandTimeoutMs: number;
		terminateMarginMs: number;
	}>;
}

export interface ExclusiveOps {
	start: () => Promise<void>;
	stop: () => Promise<void>;
}

/** Supervises the game: power state machine, console, crash restarts, persisted config. */
export class GameManager {
	readonly console: ConsoleBuffer;
	private readonly options: GameManagerOptions;
	private readonly driver: RuntimeDriver;
	private readonly lock = new Mutex();
	private readonly timings: Required<
		NonNullable<GameManagerOptions["timings"]>
	>;
	private _state: PowerState = "stopped";
	private _config: GameRuntimeConfig | null = null;
	private desiredRunning: boolean | null = null;
	private handle: GameHandle | null = null;
	private expectingExit = false;
	private readonly crashLoop = new CrashLoop();
	private gaveUp = false;
	private startedAt: number | null = null;
	private startedTimer: ReturnType<typeof setTimeout> | null = null;
	private restartTimer: ReturnType<typeof setTimeout> | null = null;
	private installAbort: AbortController | null = null;
	private startedPattern: RegExp | null = null;
	private readonly startedByQuery = new StartedByQuery(this);
	private shuttingDown = false;
	/** v6 M1: the host is about to be deleted (`host.prepareShutdown`). */
	private hostShutdown = false;
	/** The current run printed the game's EULA refusal (v5 B7). */
	private sawEulaRefusal = false;
	/** The current run reached `running`. */
	private reachedRunning = false;
	/** The last run exited because the EULA is unset; no autostart until it is accepted. */
	private eulaBlocked = false;
	/** State events waiting behind a crash report lookup (v7 P1), in order. */
	private stateQueue: Promise<void> | null = null;

	constructor(options: GameManagerOptions) {
		this.options = options;
		this.driver = options.driver;
		this.timings = {
			crashRestartDelayMs:
				options.timings?.crashRestartDelayMs ?? CRASH_RESTART_DELAY_MS,
			startedFallbackMs:
				options.timings?.startedFallbackMs ?? STARTED_FALLBACK_MS,
			stopCommandTimeoutMs:
				options.timings?.stopCommandTimeoutMs ?? STOP_COMMAND_TIMEOUT_MS,
			terminateMarginMs:
				options.timings?.terminateMarginMs ?? TERMINATE_MARGIN_MS,
		};
		this.console = new ConsoleBuffer((lines) =>
			options.emit({ event: "console", lines })
		);
	}

	get state(): PowerState {
		return this._state;
	}

	get config(): GameRuntimeConfig | null {
		return this._config;
	}

	get isRunning(): boolean {
		return this.handle !== null;
	}

	/** A crash restart is scheduled. */
	get restartPending(): boolean {
		return this.restartTimer !== null;
	}

	/** Whether the game is stopped because its EULA is not accepted (v5 B7). */
	get eulaNotAccepted(): boolean {
		return this.eulaBlocked;
	}

	get uptimeSeconds(): number {
		return this.startedAt && this.handle
			? Math.floor((Date.now() - this.startedAt) / 1000)
			: 0;
	}

	private setState(state: PowerState, reason?: string): void {
		if (this._state === state && reason === undefined) {
			return;
		}
		this._state = state;
		log.info(`state -> ${state}`, reason ? { reason } : undefined);
		const event: StateEvent =
			reason === undefined
				? { event: "state", state }
				: { event: "state", reason, state };
		const { crashReport } = this.options;
		if (state === "crashed" && crashReport) {
			// Start the lookup now (the file belongs to this crash).
			const report = crashReport().catch((error: unknown) => {
				log.warn("crash report lookup failed", error);
				return null;
			});
			this.queueStateEvent(async () => {
				const found = await report;
				this.options.emit(found ? { ...event, crashReport: found } : event);
			});
			return;
		}
		if (this.stateQueue) {
			this.queueStateEvent(() => this.options.emit(event));
			return;
		}
		this.options.emit(event);
	}

	/** Emit after every queued state event, keeping the order. */
	private queueStateEvent(send: () => void | Promise<void>): void {
		const queued = (this.stateQueue ?? Promise.resolve())
			.then(send)
			.catch((error: unknown) => log.warn("state event failed", error));
		this.stateQueue = queued;
		queued.then(() => {
			if (this.stateQueue === queued) {
				this.stateQueue = null;
			}
		});
	}

	/** Resolves once every queued state event has been emitted. */
	async settled(): Promise<void> {
		while (this.stateQueue) {
			await this.stateQueue;
		}
	}

	/** Write an agent-generated line to the console. */
	systemLine(message: string): void {
		this.console.push(`[Alchemy] ${message}`);
	}

	private persist(): Promise<void> {
		return persistState(this.options.stateDir, {
			config: this._config,
			desiredRunning: this.desiredRunning,
		});
	}

	private async loadPersisted(): Promise<void> {
		const persisted = await loadPersistedState(this.options.stateDir);
		if (persisted) {
			this.setConfig(persisted.config);
			this.desiredRunning = persisted.desiredRunning;
		}
	}

	private setConfig(config: GameRuntimeConfig | null): void {
		this._config = config;
		if (this.eulaBlocked && config) {
			const eula = runtimeEula(config);
			// Accepted since (or no longer an EULA game): autostart may resume.
			if (!eula || eulaAcceptedInEnv(config, eula)) {
				this.eulaBlocked = false;
			}
		}
		try {
			this.options.onConfig?.(config);
		} catch (error) {
			log.warn("config listener failed", error);
		}
		this.startedPattern = null;
		if (config?.startedPattern) {
			try {
				this.startedPattern = new RegExp(config.startedPattern);
			} catch {
				log.warn("invalid startedPattern; using time fallback", {
					pattern: config.startedPattern,
				});
			}
		}
	}

	private shouldAutoStart(): boolean {
		return (
			this._config !== null && (this.desiredRunning ?? this._config.autoStart)
		);
	}

	/** Load persisted state, re-attach to a surviving game, or autostart. */
	async init(): Promise<void> {
		await this.loadPersisted();
		if (this._config) {
			const handle = await this.driver
				.attach(this._config, (line) => this.onLine(line))
				.catch((error: unknown) => {
					log.warn("attach failed", error);
					return null;
				});
			if (handle) {
				this.adopt(handle);
				this.startedAt = Date.now();
				this.reachedRunning = true;
				this.setState("running", "re-attached after agent restart");
				return;
			}
			if (this.shouldAutoStart()) {
				this.start().catch((error) => log.error("autostart failed", error));
			}
		}
	}

	/** Called for every `welcome` from the control plane. */
	async onWelcome(config: GameRuntimeConfig): Promise<void> {
		await this.lock.run(async () => {
			this.setConfig(config);
			await this.persist();
		});
		if (
			!(
				this.handle ||
				this.gaveUp ||
				this.restartTimer ||
				this.eulaBlocked ||
				this.hostShutdown
			) &&
			this._state !== "installing" &&
			this.shouldAutoStart()
		) {
			await this.start().catch((error) => log.error("autostart failed", error));
		}
	}

	private adopt(handle: GameHandle): void {
		this.handle = handle;
		handle.exited.then(
			(code) => this.onExit(handle, code),
			() => this.onExit(handle, null)
		);
		this.recordPid(handle).catch((error: unknown) =>
			log.warn("could not write the e2e pid file", error)
		);
	}

	private async recordPid(handle: GameHandle): Promise<void> {
		const file = this.options.pidFile;
		if (!file) {
			return;
		}
		const pid = handle.pid ?? (await this.driver.hostPid?.());
		if (this.handle === handle && pid) {
			await writePidFile(file, pid);
		}
	}

	private onLine(line: string): void {
		this.console.push(line);
		if (!this.sawEulaRefusal && isEulaRefusalLine(line)) {
			this.sawEulaRefusal = true;
		}
		if (
			this._state === "starting" &&
			this.startedPattern &&
			this.startedPattern.test(line)
		) {
			this.markRunning();
		}
	}

	/** From `starting` only: the started line, a query answer or the fallback. */
	markRunning(reason?: string): void {
		if (this.startedTimer) {
			clearTimeout(this.startedTimer);
			this.startedTimer = null;
		}
		if (this._state === "starting") {
			this.reachedRunning = true;
			this.setState("running", reason);
		}
	}

	private onExit(handle: GameHandle, code: number | null): void {
		if (this.handle !== handle) {
			return;
		}
		this.handle = null;
		this.startedAt = null;
		if (this.startedTimer) {
			clearTimeout(this.startedTimer);
			this.startedTimer = null;
		}
		this.console.flush();
		removePidFile(this.options.pidFile);
		if (this.expectingExit || this.shuttingDown || this.hostShutdown) {
			this.expectingExit = false;
			this.systemLine("Server stopped.");
			this.setState("stopped");
			return;
		}
		const run = {
			reachedRunning: this.reachedRunning,
			sawRefusal: this.sawEulaRefusal,
		};
		if (this._config && exitedForEula(this._config, run)) {
			// Restarting cannot help: report a clear status, not a crash loop.
			this.eulaBlocked = true;
			this.systemLine(eulaConsoleHint(this._config));
			this.setState("stopped", EULA_NOT_ACCEPTED_REASON);
			return;
		}
		const reason = `Game exited unexpectedly (exit code ${code ?? "unknown"})`;
		this.systemLine(reason);
		this.setState("crashed", reason);
		const attempt = this.crashLoop.next();
		if (attempt === null) {
			this.gaveUp = true;
			this.systemLine(crashLoopLine("crash"));
			return;
		}
		this.systemLine(
			`Restarting in ${Math.round(this.timings.crashRestartDelayMs / 1000)}s (${crashLoopLine("attempt", attempt)})...`
		);
		this.restartTimer = setTimeout(() => {
			this.restartTimer = null;
			this.lock
				.run(() => this.doStart())
				.catch((error) => log.error("crash restart failed", error));
		}, this.timings.crashRestartDelayMs);
	}

	private cancelPendingRestart(): void {
		if (this.restartTimer) {
			clearTimeout(this.restartTimer);
			this.restartTimer = null;
		}
	}

	private async doStart(): Promise<void> {
		const config = this._config;
		if (!config) {
			throw new AgentError(
				"not_running",
				"No runtime configuration received from the control plane yet"
			);
		}
		if (this.handle) {
			return;
		}
		if (this.shuttingDown || this.hostShutdown) {
			throw new AgentError("busy", "Agent is shutting down");
		}
		this.cancelPendingRestart();
		const abort = new AbortController();
		this.installAbort = abort;
		this.setState("installing");
		try {
			await this.driver.install(
				config,
				(message, progress) => {
					this.options.emit({ event: "install", message, progress });
				},
				abort.signal
			);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.systemLine(`Install failed: ${message}`);
			this.setState(abort.signal.aborted ? "stopped" : "crashed", message);
			throw error;
		} finally {
			this.installAbort = null;
		}
		if (abort.signal.aborted) {
			this.setState("stopped", "install cancelled");
			return;
		}
		this.setState("starting");
		this.systemLine("Starting server...");
		this.sawEulaRefusal = false;
		this.reachedRunning = false;
		let handle: GameHandle;
		try {
			handle = await this.driver.launch(config, (line) => this.onLine(line));
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.systemLine(`Failed to start: ${message}`);
			this.setState("crashed", message);
			throw error;
		}
		this.expectingExit = false;
		this.startedAt = Date.now();
		this.adopt(handle);
		this.startedTimer = setTimeout(() => {
			this.startedTimer = null;
			this.markRunning("started pattern not seen; assuming running");
		}, this.timings.startedFallbackMs);
		this.startedByQuery.watch();
	}

	private async doStop(): Promise<void> {
		this.cancelPendingRestart();
		const { handle } = this;
		const config = this._config;
		if (!handle) {
			if (this._state !== "stopped") {
				this.setState("stopped");
			}
			return;
		}
		this.expectingExit = true;
		this.setState("stopping");
		this.systemLine("Stopping server...");
		if (config?.stopCommand) {
			try {
				await handle.write(sanitizeCommand(config.stopCommand));
			} catch (error) {
				log.warn("could not send stop command", error);
			}
		}
		// The stop grace (feature "stop-timeout"): how long the game gets to
		// save and exit after SIGTERM. Games that read no stdin have no stop
		// command and get SIGTERM at once.
		const graceSeconds = stopTimeoutSecondsOf(config);
		let code = await withTimeout(
			handle.exited,
			config?.stopCommand
				? stopCommandWaitMs(this.timings.stopCommandTimeoutMs, graceSeconds)
				: 0
		);
		if (code === undefined) {
			this.systemLine(
				config?.stopCommand
					? "Server did not stop in time; sending SIGTERM."
					: `Asking the server to save and stop (up to ${graceSeconds} seconds).`
			);
			await handle
				.terminate(graceSeconds)
				.catch((error) => log.warn("terminate failed", error));
			code = await withTimeout(
				handle.exited,
				graceSeconds * 1000 + this.timings.terminateMarginMs
			);
		}
		if (code === undefined) {
			this.systemLine("Killing server.");
			await handle.kill().catch((error) => log.warn("kill failed", error));
			await withTimeout(handle.exited, 15_000);
		}
		// Make sure the exit is processed before returning.
		this.onExit(handle, code ?? null);
	}

	private markUserIntent(running: boolean): void {
		this.desiredRunning = running;
		this.gaveUp = false;
		if (running) {
			this.crashLoop.reset();
			this.eulaBlocked = false;
		}
	}

	async start(): Promise<void> {
		await this.lock.run(async () => {
			this.markUserIntent(true);
			await this.persist();
			await this.doStart();
		});
	}

	async stop(): Promise<void> {
		this.installAbort?.abort();
		await this.lock.run(async () => {
			this.markUserIntent(false);
			await this.persist();
			await this.doStop();
		});
	}

	async restart(): Promise<void> {
		this.installAbort?.abort();
		await this.lock.run(async () => {
			this.markUserIntent(true);
			await this.persist();
			await this.doStop();
			await this.doStart();
		});
	}

	/**
	 * Hung server detection: restart a running game that stopped answering.
	 * Counts toward the crash-loop limit like a crash restart. `decide` runs
	 * first with "restarting" or "restart_limit" (then nothing restarts).
	 * Resolves false without calling `decide` when the game is not running
	 * or another power operation holds the lock.
	 */
	async restartUnresponsive(
		decide: (outcome: "restarting" | "restart_limit") => void
	): Promise<boolean> {
		const idle = !(this.lock.locked || this.shuttingDown || this.hostShutdown);
		if (!(idle && this.handle && this._state === "running")) {
			return false;
		}
		return await this.lock.run(async () => {
			if (!this.handle || this._state !== "running") {
				return false;
			}
			const attempt = this.crashLoop.next();
			if (attempt === null) {
				decide("restart_limit");
				this.systemLine(crashLoopLine("hang"));
				return false;
			}
			decide("restarting");
			this.systemLine(
				`Not responding; restarting (${crashLoopLine("attempt", attempt)})...`
			);
			await this.doStop();
			await this.doStart();
			return true;
		});
	}

	/** Kill immediately; bypasses the operation queue so it works when a stop hangs. */
	async kill(): Promise<void> {
		this.cancelPendingRestart();
		this.installAbort?.abort();
		this.markUserIntent(false);
		await this.persist();
		const { handle } = this;
		if (!handle) {
			if (!this.lock.locked) {
				this.setState("stopped");
			}
			return;
		}
		this.expectingExit = true;
		this.systemLine("Killing server.");
		await handle.kill();
		const code = await withTimeout(handle.exited, 15_000);
		this.onExit(handle, code ?? null);
	}

	/**
	 * Write a console command. `internal` commands (agent queries such as the
	 * player list) do not reveal hidden console captures.
	 */
	async sendCommand(
		command: string,
		options: { internal?: boolean } = {}
	): Promise<void> {
		const { handle } = this;
		if (!handle || this._state === "stopping") {
			throw new AgentError("not_running", "The server is not running");
		}
		// The definition says whether the game reads commands from stdin.
		if (getGame(this._config?.gameId ?? "")?.consoleInput === false) {
			throw new AgentError(
				"unsupported",
				"This game does not take console commands"
			);
		}
		const line = sanitizeCommand(command);
		if (!line) {
			throw new AgentError("invalid_params", "Command is empty");
		}
		if (!options.internal) {
			this.console.noteUserInput();
		}
		await handle.write(line);
	}

	async applyConfig(
		config: GameRuntimeConfig,
		restart: boolean
	): Promise<void> {
		await this.lock.run(async () => {
			this.setConfig(config);
			await this.persist();
			if (restart && this.handle) {
				this.systemLine("Configuration changed; restarting...");
				await this.doStop();
				await this.doStart();
			}
		});
	}

	async reinstall(wipeData: boolean): Promise<void> {
		this.installAbort?.abort();
		await this.lock.run(async () => {
			if (!this._config) {
				throw new AgentError("not_running", "No runtime configuration yet");
			}
			await this.doStop();
			this.systemLine("Reinstalling server...");
			await this.driver.remove();
			if (wipeData) {
				await mkdir(this.options.dataDir, { recursive: true });
				for (const name of await readdir(this.options.dataDir)) {
					await rm(join(this.options.dataDir, name), {
						force: true,
						recursive: true,
					});
				}
				this.systemLine("Data directory wiped.");
			}
			this.markUserIntent(true);
			await this.persist();
			await this.doStart();
		});
	}

	/** Run `fn` while holding the power lock (used by backup restore). */
	exclusive<T>(fn: (ops: ExclusiveOps) => Promise<T>): Promise<T> {
		return this.lock.run(() =>
			fn({ start: () => this.doStart(), stop: () => this.doStop() })
		);
	}

	async usage(): Promise<RuntimeUsage> {
		const usage = await this.driver.usage(this.handle).catch(() => ({
			cpuPercent: 0,
			memoryBytes: 0,
			memoryLimitBytes: 0,
		}));
		const limit = (this._config?.memoryLimitMb ?? 0) * 1024 * 1024;
		return { ...usage, memoryLimitBytes: limit || usage.memoryLimitBytes };
	}

	/**
	 * v6 M1 `host.prepareShutdown`: stop the game gracefully exactly as
	 * `power.stop` does, and refuse starts and crash restarts until
	 * {@link resumeAfterHostShutdown}. Returns whether the game was running.
	 */
	async prepareHostShutdown(): Promise<boolean> {
		this.hostShutdown = true;
		this.cancelPendingRestart();
		this.installAbort?.abort();
		const wasRunning = await this.lock.run(async () => {
			const running = this.handle !== null;
			this.markUserIntent(false);
			await this.persist();
			await this.doStop();
			return running;
		});
		this.console.flush();
		return wasRunning;
	}

	/** v6 M1 `host.cancelShutdown`: accept starts again; the game stays stopped. */
	resumeAfterHostShutdown(): void {
		this.hostShutdown = false;
	}

	/** Graceful shutdown: stop the game with its stop command. */
	async shutdown(): Promise<void> {
		this.cancelPendingRestart();
		this.installAbort?.abort();
		await this.lock.run(async () => {
			await this.doStop();
			this.shuttingDown = true;
		});
		this.console.flush();
	}
}
