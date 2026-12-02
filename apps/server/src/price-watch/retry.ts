/**
 * Retry pacing of the price watch's outside calls (Polar sync, notice
 * emails, Polar subscription moves): a growing wait between attempts, and
 * operator alerts at the first failure and then at every fourth power
 * (1, 4, 16, 64, ...), so a lasting failure is reported without a flood.
 */

const BASE_MS = 5 * 60_000;
const MAX_MS = 6 * 60 * 60_000;

/** Wait before the next attempt after `attempts` failed ones. */
export function retryDelayMs(attempts: number): number {
	if (attempts <= 0) {
		return 0;
	}
	return Math.min(BASE_MS * 2 ** (attempts - 1), MAX_MS);
}

/** Whether the next attempt is due at `now`. */
export function retryDue(
	attempts: number,
	attemptedAt: Date | null,
	now: Date
): boolean {
	return (
		!attemptedAt ||
		now.getTime() - attemptedAt.getTime() >= retryDelayMs(attempts)
	);
}

/** Whether failure number `attempts` is reported to operators. */
export function alertsAtAttempt(attempts: number): boolean {
	let mark = 1;
	while (mark < attempts) {
		mark *= 4;
	}
	return mark === attempts;
}
