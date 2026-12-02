import { createLogger } from "./log";

const log = createLogger("agent");

/**
 * Long-running power operations (docker pull, graceful stop, restore) can take
 * minutes. Wait up to `graceMs`: errors raised in that window (no config,
 * busy, ...) are returned to the caller; after it the RPC answers ok and the
 * operation continues, reporting progress through state/install/backup events.
 */
export const OPERATION_GRACE_MS = 10_000;

export async function withGrace<T>(
	operation: Promise<T>,
	label: string,
	graceMs = OPERATION_GRACE_MS
): Promise<{ ok: true }> {
	let finished = false;
	const tracked = operation.then(
		() => {
			finished = true;
		},
		(error: unknown) => {
			finished = true;
			throw error;
		}
	);
	let timer: ReturnType<typeof setTimeout> | undefined;
	const grace = new Promise<void>((resolve) => {
		timer = setTimeout(resolve, graceMs);
	});
	try {
		await Promise.race([tracked, grace]);
	} finally {
		clearTimeout(timer);
	}
	if (!finished) {
		tracked.catch((error) => log.error(`${label} failed`, error));
	}
	return { ok: true };
}
