/**
 * Timings of the game supervisor (`GameManager`): stop command wait, stop
 * grace margin, the stop budget, the started fallback and the crash restart
 * delay.
 */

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
/** Delay before a crashed game is started again. */
export const CRASH_RESTART_DELAY_MS = 5000;
