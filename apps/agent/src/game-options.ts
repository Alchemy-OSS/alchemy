import type { CrashReport } from "@alchemy/shared/crashes";
import type { AgentEvent, GameRuntimeConfig } from "@alchemy/shared/protocol";
import {
	CRASH_RESTART_DELAY_MS,
	STARTED_FALLBACK_MS,
	STOP_COMMAND_TIMEOUT_MS,
	TERMINATE_MARGIN_MS,
} from "./game-timing";
import type { RuntimeDriver } from "./runtime/types";

// biome-ignore lint/performance/noBarrelFile: one shared constant for game.ts
export { ZERO_USAGE } from "./runtime/types";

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
	/**
	 * Address the started-by-query check asks (`AGENT_QUERY_HOST`, default
	 * 127.0.0.1). srcds bound to 0.0.0.0 does not answer on loopback (#72).
	 */
	queryHost?: string;
	stateDir: string;
	/** Overrides for tests. */
	timings?: Partial<GameTimings>;
}

export interface GameTimings {
	crashRestartDelayMs: number;
	startedFallbackMs: number;
	stopCommandTimeoutMs: number;
	terminateMarginMs: number;
}

export interface ExclusiveOps {
	start: () => Promise<void>;
	stop: () => Promise<void>;
}

/** The supervisor's timings: the defaults with any test overrides. */
export function resolveGameTimings(
	overrides: Partial<GameTimings> = {}
): GameTimings {
	return {
		crashRestartDelayMs:
			overrides.crashRestartDelayMs ?? CRASH_RESTART_DELAY_MS,
		startedFallbackMs: overrides.startedFallbackMs ?? STARTED_FALLBACK_MS,
		stopCommandTimeoutMs:
			overrides.stopCommandTimeoutMs ?? STOP_COMMAND_TIMEOUT_MS,
		terminateMarginMs: overrides.terminateMarginMs ?? TERMINATE_MARGIN_MS,
	};
}
