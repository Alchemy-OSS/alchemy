import type { PlayersSnapshot } from "@alchemy/shared/players";
import type {
	AgentEvent,
	GameRuntimeConfig,
	PowerState,
} from "@alchemy/shared/protocol";
import {
	UNRESPONSIVE_CHECK_INTERVAL_MS,
	UNRESPONSIVE_STARTUP_GRACE_MS,
	type UnresponsiveEvent,
	type UnresponsiveOutcome,
} from "@alchemy/shared/unresponsive";
import { createLogger } from "./log";

const log = createLogger("unresponsive");

export type RestartDecision = Exclude<UnresponsiveOutcome, "notified">;

export interface UnresponsiveDetectorOptions {
	config: () => GameRuntimeConfig | null;
	emit: (event: UnresponsiveEvent) => void;
	/** Start-up grace after `running` (default UNRESPONSIVE_STARTUP_GRACE_MS). */
	graceMs?: number;
	/** How often {@link UnresponsiveDetector.tick} runs (default UNRESPONSIVE_CHECK_INTERVAL_MS). */
	intervalMs?: number;
	now?: () => number;
	/** True while checks must not count (the host is shutting down: sleep, destroy, plan change). */
	paused: () => boolean;
	/**
	 * Restart the game, counting toward the crash-loop limit
	 * (`GameManager.restartUnresponsive`). Calls `decide` before it restarts;
	 * resolves false without calling it when the game is not running or busy.
	 */
	restart: (decide: (outcome: RestartDecision) => void) => Promise<boolean>;
	/** The newest player poll (`PlayerTracker.latest`). */
	snapshot: () => PlayersSnapshot | null;
	state: () => PowerState;
}

/**
 * Hung server detection (feature "hung-detect", see
 * `@alchemy/shared/unresponsive`). Reads the player polls the
 * PlayerTracker already makes: a poll of a running game without an answer
 * is a failed check. Judges a run only after the game answered once and
 * after the start-up grace; never counts while a backup runs, the host
 * shuts down, or the game is not `running`.
 */
export class UnresponsiveDetector {
	private readonly options: UnresponsiveDetectorOptions;
	private readonly now: () => number;
	private readonly graceMs: number;
	private timer: ReturnType<typeof setInterval> | null = null;
	/** When the current run reached `running`; null while not running. */
	private runningSince: number | null = null;
	/** The game answered at least once in this run. */
	private armed = false;
	private failures = 0;
	private firstFailureAt: number | null = null;
	/** `fetchedAt` of the last snapshot judged. */
	private lastFetchedAt = 0;
	/** The game was reported not responding and has not answered since. */
	private reported: UnresponsiveOutcome | null = null;
	private restarting = false;
	/** Backups being created or restored. */
	private readonly backups = new Set<string>();

	constructor(options: UnresponsiveDetectorOptions) {
		this.options = options;
		this.now = options.now ?? Date.now;
		this.graceMs = options.graceMs ?? UNRESPONSIVE_STARTUP_GRACE_MS;
	}

	/** Failed checks in a row so far (tests). */
	get failedChecks(): number {
		return this.failures;
	}

	start(): void {
		if (this.timer) {
			return;
		}
		this.timer = setInterval(
			() => this.tick(),
			this.options.intervalMs ?? UNRESPONSIVE_CHECK_INTERVAL_MS
		);
		this.timer.unref?.();
	}

	stop(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
	}

	/** Every agent event passes through here (state changes and backups). */
	observe(event: AgentEvent): void {
		if (event.event === "state") {
			this.runningSince = event.state === "running" ? this.now() : null;
			this.armed = false;
			this.reported = null;
			this.resetStreak();
			return;
		}
		if (event.event === "backup") {
			const { id, status } = event.backup;
			if (status === "creating" || status === "restoring") {
				this.backups.add(id);
			} else {
				this.backups.delete(id);
			}
		}
	}

	/** Judge the newest player poll. */
	tick(): void {
		const settings = this.options.config()?.unresponsive;
		if (!settings || this.options.state() !== "running") {
			this.resetStreak();
			return;
		}
		// Re-attached after an agent restart: the run started before we saw it.
		this.runningSince ??= this.now();
		if (this.restarting || this.options.paused() || this.backups.size > 0) {
			this.resetStreak();
			return;
		}
		const snapshot = this.options.snapshot();
		if (!snapshot || snapshot.fetchedAt === this.lastFetchedAt) {
			return;
		}
		this.lastFetchedAt = snapshot.fetchedAt;
		if (snapshot.fetchedAt < this.runningSince) {
			return;
		}
		if (snapshot.supported) {
			this.answered();
			return;
		}
		if (!this.armed || snapshot.fetchedAt < this.runningSince + this.graceMs) {
			return;
		}
		this.failures += 1;
		this.firstFailureAt ??= snapshot.fetchedAt;
		const unansweredMs = snapshot.fetchedAt - this.firstFailureAt;
		if (
			this.reported === null &&
			this.failures >= settings.failedChecks &&
			unansweredMs >= settings.windowMs
		) {
			this.detected(settings.action, unansweredMs);
		}
	}

	private answered(): void {
		this.armed = true;
		const { reported } = this;
		if (reported === "notified" || reported === "restart_limit") {
			this.options.emit({
				event: "unresponsive",
				failedChecks: this.failures,
				phase: "recovered",
				unansweredMs: Math.max(
					0,
					this.lastFetchedAt - (this.firstFailureAt ?? this.lastFetchedAt)
				),
			});
		}
		this.reported = null;
		this.resetStreak();
	}

	private detected(action: "notify" | "restart", unansweredMs: number): void {
		const base: UnresponsiveEvent = {
			event: "unresponsive",
			failedChecks: this.failures,
			phase: "detected",
			unansweredMs,
		};
		if (action === "notify") {
			this.reported = "notified";
			this.options.emit({ ...base, outcome: "notified" });
			return;
		}
		this.restarting = true;
		let decided = false;
		this.options
			.restart((outcome) => {
				decided = true;
				this.reported = outcome;
				this.options.emit({ ...base, outcome });
			})
			.then((restarted) => {
				if (!(restarted || decided)) {
					// Busy or no longer running: judge again from scratch.
					this.resetStreak();
				}
			})
			.catch((error: unknown) => log.warn("restart failed", error))
			.finally(() => {
				this.restarting = false;
			});
	}

	private resetStreak(): void {
		this.failures = 0;
		this.firstFailureAt = null;
	}
}
