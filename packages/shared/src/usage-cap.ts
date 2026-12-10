/**
 * Monthly cap of usage billing (money review #3). A server never pays
 * more per billing month than its plan's `priceMonthlyCents`, and each
 * add-on never more than its own `priceMonthlyCents`. The billing month is
 * the UTC calendar month, the same month the usage minimum is settled on
 * (`monthKey` in the server's usage-minimum).
 *
 * Plan changes inside a month: every day of the month counts at the
 * highest monthly price of any plan the server had on that day; days the
 * server was not billed yet (before it was created, or still to come)
 * count at its current plan. The cap is the sum of those day prices
 * divided by the number of days in the month. Without a plan change the
 * cap is exactly the plan's monthly price.
 */

const MINUTE_MS = 60_000;
/** Tolerance of the float division in {@link billableMinutes}. */
const EPSILON = 1e-9;

/** Day prices of a month: day of month ("1" to "31") to monthly cents. */
export type DayPrices = Readonly<Record<string, number>>;

/** `YYYY-MM` (UTC) of a date. */
export function capMonthKey(date: Date): string {
	return date.toISOString().slice(0, 7);
}

/** Number of days of the UTC month containing `date`. */
export function daysInMonth(date: Date): number {
	return new Date(
		Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)
	).getUTCDate();
}

/** Start of the UTC month after the one containing `date`. */
export function nextMonthStart(date: Date): Date {
	return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
}

/**
 * Days of the month (UTC, "1" to "31") touched by `minutes` starting at
 * `from`, which never cross a month (the meter splits at the month end).
 */
export function touchedDays(from: Date, minutes: number): string[] {
	const last = new Date(from.getTime() + Math.max(0, minutes - 1) * MINUTE_MS);
	const days: string[] = [];
	for (
		let day = from.getUTCDate();
		day <= last.getUTCDate() && last.getUTCMonth() === from.getUTCMonth();
		day += 1
	) {
		days.push(String(day));
	}
	return days.length > 0 ? days : [String(from.getUTCDate())];
}

/** Day prices with `priceCents` raised on `days` (the highest plan of a day wins). */
export function withDayPrice(
	prices: DayPrices,
	days: readonly string[],
	priceCents: number
): Record<string, number> {
	const merged: Record<string, number> = { ...prices };
	for (const day of days) {
		merged[day] = Math.max(merged[day] ?? 0, priceCents);
	}
	return merged;
}

/** The plan cap of a month, in cents (see the rule at the top of the file). */
export function monthlyCapCents(input: {
	currentPriceCents: number;
	dayPrices: DayPrices;
	days: number;
}): number {
	let total = 0;
	for (let day = 1; day <= input.days; day += 1) {
		total += input.dayPrices[String(day)] ?? input.currentPriceCents;
	}
	return total / input.days;
}

/** Cents of `minutes` at an hourly price. */
export function minutesCents(minutes: number, hourlyCents: number): number {
	return (minutes * hourlyCents) / 60;
}

/**
 * How many of `minutes` can still be billed at `hourlyCents` before
 * `billedCents` reaches `capCents`. Partial minutes are not billed, so the
 * total stays at or under the cap. A cap, price or billed total that is not
 * a number (a missing price read as NaN) bills nothing: the cap fails
 * closed.
 */
export function billableMinutes(input: {
	billedCents: number;
	capCents: number;
	hourlyCents: number;
	minutes: number;
}): number {
	if (
		!(
			Number.isFinite(input.capCents) &&
			Number.isFinite(input.hourlyCents) &&
			Number.isFinite(input.billedCents)
		)
	) {
		return 0;
	}
	if (input.hourlyCents <= 0) {
		return input.minutes;
	}
	const left = input.capCents - input.billedCents;
	if (left <= 0) {
		return 0;
	}
	const fits = Math.floor((left * 60) / input.hourlyCents + EPSILON);
	return Math.max(0, Math.min(input.minutes, fits));
}

/**
 * Split `capped` minutes over consecutive slices from the end: the first
 * minutes of an advance are billed, the last ones are over the cap.
 * Returns the capped minutes of each slice.
 */
export function cappedFromEnd(
	sliceMinutes: readonly number[],
	capped: number
): number[] {
	const result = sliceMinutes.map(() => 0);
	let left = Math.max(0, capped);
	for (
		let index = sliceMinutes.length - 1;
		index >= 0 && left > 0;
		index -= 1
	) {
		const take = Math.min(left, sliceMinutes[index] ?? 0);
		result[index] = take;
		left -= take;
	}
	return result;
}
