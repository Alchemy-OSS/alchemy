/*
 * What the shared date and time field shows and understands. Its value is the
 * one a browser's own field has, "YYYY-MM-DDTHH:mm": a local date and time
 * without a zone, or "" while there is none. Nothing here converts zones.
 */

const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];

const VALUE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/;
const ISO_DATE = /^([1-9]\d{3})-(\d{1,2})-(\d{1,2})/;
const MONTH_FIRST =
	/^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+([1-9]\d{3})/i;
const DAY_FIRST =
	/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\.?,?\s+([1-9]\d{3})/i;
const TIME = /^(\d{1,2})(?::?(\d{2}))?\s*(am|pm)?$/i;
/** What may stand between a typed date and its time. */
const BETWEEN = /^[\s,T]+/;

const pad = (value: number) => String(value).padStart(2, "0");

/** 1 to 12 for a month's name or its first letters, 0 for anything else. */
function monthOf(word = ""): number {
	const start = word.toLowerCase();
	return MONTHS.findIndex((name) => name.toLowerCase().startsWith(start)) + 1;
}

/** "YYYY-MM-DD", or null for a day the calendar does not have. */
function isoDate(year: number, month: number, day: number): string | null {
	const exists =
		month >= 1 &&
		month <= 12 &&
		day >= 1 &&
		day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
	return exists ? `${year}-${pad(month)}-${pad(day)}` : null;
}

/** The date at the start of `text` and what follows it. */
function readDate(text: string): { date: string | null; rest: string } | null {
	const iso = ISO_DATE.exec(text);
	if (iso) {
		return {
			date: isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3])),
			rest: text.slice(iso[0].length),
		};
	}
	const monthFirst = MONTH_FIRST.exec(text);
	if (monthFirst) {
		const [, month, day, year] = monthFirst;
		return {
			date: isoDate(Number(year), monthOf(month), Number(day)),
			rest: text.slice(monthFirst[0].length),
		};
	}
	const dayFirst = DAY_FIRST.exec(text);
	if (dayFirst) {
		const [, day, month, year] = dayFirst;
		return {
			date: isoDate(Number(year), monthOf(month), Number(day)),
			rest: text.slice(dayFirst[0].length),
		};
	}
	return null;
}

/** "HH:mm" from "18:00", "1800", "6 pm" or "6:00 PM"; null when it is no time. */
export function parseTime(text: string): string | null {
	const match = TIME.exec(text.trim());
	const half = match?.[3]?.toLowerCase();
	// A lone number could be either half of the day.
	if (!(match && (match[2] || half))) {
		return null;
	}
	const hour = Number(match[1]);
	const minute = Number(match[2] ?? 0);
	if (minute > 59 || (half ? hour < 1 || hour > 12 : hour > 23)) {
		return null;
	}
	const afternoon = half === "pm" ? 12 : 0;
	return `${pad(half ? (hour % 12) + afternoon : hour)}:${pad(minute)}`;
}

/**
 * The value for typed text: "2027-01-03 18:00", "Jan 3, 2027, 6:00 PM" or
 * "3 January 2027 18:00". A date without a time takes `time` ("HH:mm"). Null
 * while it is not a full date and time.
 */
export function parseDateTime(text: string, time: string): string | null {
	const found = readDate(text.trim());
	if (!found?.date) {
		return null;
	}
	const rest = found.rest.replace(BETWEEN, "");
	const clock = rest ? parseTime(rest) : time;
	return clock ? `${found.date}T${clock}` : null;
}

/** "18:00" as "6:00 PM". */
export function timeText(time: string): string {
	const [hour, minute] = time.split(":");
	if (!(hour && minute)) {
		return "";
	}
	const hours = Number(hour);
	return `${hours % 12 || 12}:${minute} ${hours < 12 ? "AM" : "PM"}`;
}

/** The value as the panel writes dates: "Jan 3, 2027, 6:00 PM". */
export function dateTimeText(value: string): string {
	const match = VALUE.exec(value);
	if (!match) {
		return "";
	}
	const [, year, month, day, time = ""] = match;
	const name = MONTHS[Number(month) - 1]?.slice(0, 3);
	return `${name} ${Number(day)}, ${year}, ${timeText(time)}`;
}

/** The "HH:mm" part of a value, "" when there is none. */
export function timeOf(value: string): string {
	return VALUE.exec(value)?.[4] ?? "";
}

/** The day of a value for the calendar, which counts in the browser's zone. */
export function dayOf(value: string): Date | undefined {
	const match = VALUE.exec(value);
	return match
		? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
		: undefined;
}

/** The value for a day picked in the calendar at `time` ("HH:mm"). */
export function valueAt(day: Date, time: string): string {
	return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}T${time}`;
}
