/**
 * Amount held by a spend that is still running (an AI answer), in the unit
 * of the record holding it (millicredits on a wallet, micro dollars on the
 * AI daily spend). A hold is released or settled when the spend ends; one
 * older than {@link HOLD_TTL_MS} belongs to a process that died and stops
 * counting.
 */
export interface Hold {
	amount: number;
	at: Date;
	id: string;
}

/**
 * Longest a hold counts. An AI answer is aborted after
 * {@link AI_ANSWER_TIMEOUT_MS}, well before its hold expires.
 */
export const HOLD_TTL_MS = 15 * 60_000;
/** An AI answer still running after this is aborted (and settled at its real cost). */
export const AI_ANSWER_TIMEOUT_MS = 10 * 60_000;

/** Sum of the amounts of `items`. */
export function totalAmount(items: readonly { amount: number }[]): number {
	let total = 0;
	for (const item of items) {
		total += item.amount;
	}
	return total;
}

/** Holds that still count at `now`. */
export function liveHolds<T extends Hold>(holds: readonly T[], now: Date): T[] {
	const oldest = now.getTime() - HOLD_TTL_MS;
	return holds.filter((hold) => hold.at.getTime() >= oldest);
}

/** Start of the window in which a hold still counts. */
export function holdsExpireBefore(now: Date): Date {
	return new Date(now.getTime() - HOLD_TTL_MS);
}
