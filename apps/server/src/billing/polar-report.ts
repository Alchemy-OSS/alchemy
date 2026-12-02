/**
 * How usage events reach Polar, for every meter (server buckets in
 * `./usage`, account add-ons in `./account-addon-meter`): a batch per
 * ingest call; when Polar refuses a batch with a 4xx, one item per call so
 * a single bad event cannot hold the others back; when Polar cannot be
 * reached, stop until the next tick. Failed items back off, and an item
 * Polar keeps refusing on its own is written off after
 * {@link MAX_REJECTED_ATTEMPTS}.
 */

/** Outbox retry backoff: 5 min · 2^attempts, capped at 6 h. */
const BACKOFF_BASE_MS = 5 * 60_000;
const BACKOFF_MAX_MS = 6 * 60 * 60_000;
/** An item rejected alone (4xx) this many times is written off. */
export const MAX_REJECTED_ATTEMPTS = 10;

/** Delay before the next ingest attempt after `attempts` failures. */
export function usageBackoffMs(attempts: number): number {
	return Math.min(BACKOFF_BASE_MS * 2 ** Math.max(0, attempts), BACKOFF_MAX_MS);
}

/** Polar answered 4xx (validation): retrying the same payload will not help. */
export function isClientRejection(error: unknown): boolean {
	const status = (error as { statusCode?: unknown } | null)?.statusCode;
	return typeof status === "number" && status >= 400 && status < 500;
}

/**
 * Whether a failed item is written off instead of retried: Polar refused it
 * on its own (not as part of a batch) and this was its last allowed try.
 */
export function writtenOff(
	attemptsBefore: number,
	rejectedAlone: boolean
): boolean {
	return rejectedAlone && attemptsBefore + 1 >= MAX_REJECTED_ATTEMPTS;
}

export interface ReportPorts<T> {
	/**
	 * Record a failure of `items`; `rejectedAlone` when Polar refused a
	 * single item with a 4xx (see {@link writtenOff}).
	 */
	failed: (items: T[], error: unknown, rejectedAlone: boolean) => Promise<void>;
	/** Ingest the items (one Polar call) and mark them sent; resolves to the events sent. */
	send: (items: T[]) => Promise<number>;
}

export interface ReportResult {
	sent: number;
	/** Polar could not be reached: the caller stops for this tick. */
	unreachable: boolean;
}

async function sendAlone<T>(
	items: T[],
	ports: ReportPorts<T>
): Promise<ReportResult> {
	let sent = 0;
	for (const item of items) {
		try {
			sent += await ports.send([item]);
		} catch (error) {
			await ports.failed([item], error, isClientRejection(error));
			if (!isClientRejection(error)) {
				return { sent, unreachable: true };
			}
		}
	}
	return { sent, unreachable: false };
}

/** Report one batch with the fallback described above. */
export async function reportBatch<T>(
	items: T[],
	ports: ReportPorts<T>
): Promise<ReportResult> {
	try {
		return { sent: await ports.send(items), unreachable: false };
	} catch (error) {
		if (!isClientRejection(error) || items.length === 1) {
			await ports.failed(
				items,
				error,
				isClientRejection(error) && items.length === 1
			);
			return { sent: 0, unreachable: !isClientRejection(error) };
		}
	}
	return await sendAlone(items, ports);
}
