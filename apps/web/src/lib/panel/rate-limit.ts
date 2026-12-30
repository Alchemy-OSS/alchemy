import { ApiRequestError } from "@/lib/api-request";
import { retryAfterSeconds } from "./players-pro-actions";

/** The wait when a "too many requests" answer names no time (`upload_limit`). */
export const UNNAMED_WAIT_SECONDS = 3;

/**
 * Seconds to wait before a refused request is sent again. Null when the
 * error is not "too many requests", so waiting would not help. Never under
 * a second: a short wait must not turn into a loop of refused requests.
 */
export function rateLimitWait(error: unknown): number | null {
	if (!(error instanceof ApiRequestError && error.status === 429)) {
		return null;
	}
	return Math.max(1, retryAfterSeconds(error.details) ?? UNNAMED_WAIT_SECONDS);
}

/** Waits in a row for one request before giving up. */
const MAX_WAITS = 10;

function pause(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}

/** Sends a request; on "too many requests" waits and sends it again. */
export async function sendWithWaits<T>(
	send: () => Promise<T>,
	sleep: (ms: number) => Promise<void> = pause
): Promise<T> {
	for (let waits = 0; ; waits += 1) {
		try {
			// biome-ignore lint/performance/noAwaitInLoops: one try after another on purpose.
			return await send();
		} catch (error) {
			const seconds = rateLimitWait(error);
			if (seconds === null || waits >= MAX_WAITS) {
				throw error;
			}
			await sleep(seconds * 1000);
		}
	}
}
