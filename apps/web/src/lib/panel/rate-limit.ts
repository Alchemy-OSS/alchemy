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
