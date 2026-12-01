/** Window of the crash-loop rule. */
export const CRASH_WINDOW_MS = 10 * 60 * 1000;
/** Automatic restarts allowed within CRASH_WINDOW_MS. */
export const MAX_CRASH_RESTARTS = 3;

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
