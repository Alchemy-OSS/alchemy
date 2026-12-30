import { ApiRequestError } from "@/lib/api-request";

/**
 * While the panel's live connection is refused or down (#65), it refreshes
 * stats, status and the console over plain requests instead.
 */

/** How often the panel refreshes while it can't stay live. */
export const FALLBACK_POLL_MS = 5000;

/** Console lines asked for on each refresh. */
export const FALLBACK_CONSOLE_LINES = 200;

/**
 * `read`, until the API refuses it (403: no permission). After any other
 * error, such as a lost connection, the next call reads again.
 */
export function untilRefused(read: () => Promise<void>): () => Promise<void> {
	let refused = false;
	return async () => {
		if (refused) {
			return;
		}
		try {
			await read();
		} catch (error) {
			if (error instanceof ApiRequestError && error.status === 403) {
				refused = true;
			}
		}
	};
}

/**
 * The lines of `latest` that came after `previous`, two reads of the newest
 * console lines: `previous` with its oldest lines dropped must line up with
 * the start of `latest`. Null when they don't line up at all (the log was
 * cleared or more lines came than one read holds), so the caller shows
 * `latest` whole.
 */
export function newConsoleLines(
	previous: readonly string[],
	latest: readonly string[]
): string[] | null {
	if (previous.length === 0) {
		return latest.length === 0 ? [] : null;
	}
	for (let dropped = 0; dropped < previous.length; dropped += 1) {
		const overlap = previous.length - dropped;
		if (overlap > latest.length) {
			continue;
		}
		let lined = true;
		for (let i = 0; i < overlap; i += 1) {
			if (previous[dropped + i] !== latest[i]) {
				lined = false;
				break;
			}
		}
		if (lined) {
			return latest.slice(overlap);
		}
	}
	return null;
}
