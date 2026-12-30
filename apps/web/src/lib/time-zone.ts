/**
 * Zone maths for dates on screen. Everything here takes the zone as an
 * argument: a formatter made once with no zone keeps the one it started in,
 * which is wrong as soon as the reader travels. The reader's own zone comes
 * from `viewer-time-zone.ts`.
 */

const DAY_MS = 86_400_000;

/** The browser's IANA zone (falls back to UTC). */
export function browserTimeZone(): string {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
	} catch {
		return "UTC";
	}
}

/** What a wall clock and calendar in a zone show at one moment. */
export interface ZonedDate {
	day: number;
	hour: number;
	minute: number;
	/** 1 to 12. */
	month: number;
	year: number;
}

const partFormatters = new Map<string, Intl.DateTimeFormat>();

function partFormatter(timeZone: string): Intl.DateTimeFormat {
	let formatter = partFormatters.get(timeZone);
	if (!formatter) {
		formatter = new Intl.DateTimeFormat("en-US", {
			day: "numeric",
			hour: "numeric",
			hourCycle: "h23",
			minute: "numeric",
			month: "numeric",
			timeZone,
			year: "numeric",
		});
		partFormatters.set(timeZone, formatter);
	}
	return formatter;
}

export function zonedDate(date: Date, timeZone: string): ZonedDate {
	const parts = new Map(
		partFormatter(timeZone)
			.formatToParts(date)
			.map((part) => [part.type, Number(part.value)])
	);
	const read = (type: Intl.DateTimeFormatPartTypes) => parts.get(type) ?? 0;
	return {
		day: read("day"),
		hour: read("hour"),
		minute: read("minute"),
		month: read("month"),
		year: read("year"),
	};
}

/** "09:05" on the clock of a zone. */
export function clockIn(date: Date, timeZone: string): string {
	const { hour, minute } = zonedDate(date, timeZone);
	return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/**
 * The calendar day a moment falls on in a zone, as a running number: two
 * moments share it when they are on the same date there, and the difference
 * is the number of dates between them.
 */
export function dayNumber(date: Date, timeZone: string): number {
	const { day, month, year } = zonedDate(date, timeZone);
	return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

/** "Asia/Kuala_Lumpur" the way people write it. */
export function timeZoneLabel(timeZone: string): string {
	return timeZone.replaceAll("_", " ");
}

/**
 * What a screen reader says for a zone button. The label alone would replace
 * the text on the button, and the chosen zone with it (#274).
 */
export function timeZoneButtonName(label: string, chosen: string): string {
	return `${label}: ${chosen}`;
}
