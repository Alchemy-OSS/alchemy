/**
 * The clock on the wall in a time zone, and back to the moment it shows.
 * Pure. Follows the control plane when clocks change (scheduler/cron.ts).
 */

const DAY_MS = 86_400_000;

export interface WallClock {
	day: number;
	hour: number;
	minute: number;
	month: number;
	year: number;
}

/** Throws for a zone the browser does not know. */
export function zoneFormatter(timeZone: string): Intl.DateTimeFormat {
	return new Intl.DateTimeFormat("en-US", {
		day: "numeric",
		hour: "numeric",
		hourCycle: "h23",
		minute: "numeric",
		month: "numeric",
		timeZone,
		year: "numeric",
	});
}

export function wallClock(
	formatter: Intl.DateTimeFormat,
	instant: number
): WallClock {
	const out: WallClock = { day: 1, hour: 0, minute: 0, month: 1, year: 1970 };
	for (const part of formatter.formatToParts(new Date(instant))) {
		if (part.type in out) {
			out[part.type as keyof WallClock] = Number(part.value);
		}
	}
	return out;
}

function asUtc(clock: WallClock): number {
	return Date.UTC(
		clock.year,
		clock.month - 1,
		clock.day,
		clock.hour,
		clock.minute
	);
}

/**
 * The moments the given times happen on one day of a zone, in order. A time
 * in the hour that is lost when clocks go forward happens an hour later. A
 * time in the hour that happens twice when clocks go back counts the first
 * time, and with `bothPasses` the second time too.
 */
export function instantsOnDay(
	formatter: Intl.DateTimeFormat,
	day: Pick<WallClock, "day" | "month" | "year">,
	times: readonly { hour: number; minute: number }[],
	bothPasses: boolean
): number[] {
	const offsetAt = (instant: number) =>
		asUtc(wallClock(formatter, instant)) - instant;
	const midnight = asUtc({ ...day, hour: 0, minute: 0 });
	const before = offsetAt(midnight - DAY_MS);
	const after = offsetAt(midnight + 2 * DAY_MS);
	const instants = new Set<number>();
	for (const time of times) {
		const target = asUtc({ ...day, ...time });
		const first = target - before;
		if (before === after) {
			instants.add(first);
			continue;
		}
		const second = target - after;
		const firstIsReal = offsetAt(first) === before;
		const secondIsReal = offsetAt(second) === after;
		if (firstIsReal || !secondIsReal) {
			instants.add(first);
		}
		if (secondIsReal && (bothPasses || !firstIsReal)) {
			instants.add(second);
		}
	}
	return [...instants].sort((a, b) => a - b);
}
