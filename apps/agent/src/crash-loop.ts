import {
	CRASH_WINDOW_MS,
	CRASH_WINDOW_TEXT,
	MAX_CRASH_RESTARTS,
} from "@alchemy/shared/crash-loop";

/**
 * The crash-loop rule shared by crash restarts and hung server restarts: at
 * most MAX_CRASH_RESTARTS automatic restarts within CRASH_WINDOW_MS.
 */
export class CrashLoop {
	private restarts: number[] = [];

	/**
	 * Counts one more automatic restart and answers its attempt number, or
	 * null (nothing counted) when the limit is reached.
	 */
	next(now = Date.now()): number | null {
		this.restarts = this.restarts.filter((t) => now - t < CRASH_WINDOW_MS);
		if (this.restarts.length >= MAX_CRASH_RESTARTS) {
			return null;
		}
		this.restarts.push(now);
		return this.restarts.length;
	}

	/** A start the user asked for begins a new count. */
	reset(): void {
		this.restarts = [];
	}
}

/**
 * The console words of the rule: the attempt count of a restart, and why
 * the agent stopped restarting after crashes or after the game stopped
 * answering.
 */
export function crashLoopLine(
	kind: "attempt" | "crash" | "hang",
	attempt = 0
): string {
	switch (kind) {
		case "attempt":
			return `attempt ${attempt}/${MAX_CRASH_RESTARTS}`;
		case "crash":
			return `Crashed ${MAX_CRASH_RESTARTS + 1} times within ${CRASH_WINDOW_TEXT}; not restarting automatically.`;
		default:
			return `Not responding, but restarted ${MAX_CRASH_RESTARTS} times within ${CRASH_WINDOW_TEXT}; not restarting automatically.`;
	}
}
