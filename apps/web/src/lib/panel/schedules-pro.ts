import type {
	CreateScheduleInput,
	ScheduleDto,
} from "@alchemy/shared/schedules";

import { describeCron } from "./cron";
import { stepSummary } from "./schedule-steps";

/**
 * Schedules tab, power-user helpers: when a schedule runs next in plain
 * words, a preview of the coming runs of a cron expression, search and
 * duplicate. Pure. The control plane decides the real next run; the
 * preview follows the same rules for the shapes it understands and stays
 * silent (null) for the rest.
 */

const WHITESPACE = /\s+/;
const NUMBER = /^\d+$/;

const MONTH_ALIASES = [
	"JAN",
	"FEB",
	"MAR",
	"APR",
	"MAY",
	"JUN",
	"JUL",
	"AUG",
	"SEP",
	"OCT",
	"NOV",
	"DEC",
];
const DAY_ALIASES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

interface FieldSpec {
	/** Value of the first alias (months start at 1, days at 0). */
	aliasBase?: number;
	aliases?: readonly string[];
	max: number;
	min: number;
}

const FIELDS: readonly FieldSpec[] = [
	{ max: 59, min: 0 },
	{ max: 23, min: 0 },
	{ max: 31, min: 1 },
	{ aliasBase: 1, aliases: MONTH_ALIASES, max: 12, min: 1 },
	// 7 is Sunday too.
	{ aliasBase: 0, aliases: DAY_ALIASES, max: 7, min: 0 },
];

export interface ParsedCron {
	/** Day of month and day of week are both limited: either one matching is enough. */
	dayEither: boolean;
	daysOfMonth: ReadonlySet<number>;
	/** 0 is Sunday. */
	daysOfWeek: ReadonlySet<number>;
	domAny: boolean;
	dowAny: boolean;
	hours: readonly number[];
	minutes: readonly number[];
	months: ReadonlySet<number>;
}

function fieldValue(token: string, spec: FieldSpec): number | null {
	if (NUMBER.test(token)) {
		const value = Number(token);
		return value >= spec.min && value <= spec.max ? value : null;
	}
	const index = spec.aliases?.indexOf(token.toUpperCase()) ?? -1;
	return index < 0 ? null : index + (spec.aliasBase ?? 0);
}

function rangeOf(body: string, spec: FieldSpec): [number, number] | null {
	if (body === "*") {
		return [spec.min, spec.max];
	}
	const dash = body.indexOf("-");
	if (dash < 0) {
		const value = fieldValue(body, spec);
		return value === null ? null : [value, value];
	}
	const from = fieldValue(body.slice(0, dash), spec);
	const to = fieldValue(body.slice(dash + 1), spec);
	return from === null || to === null || from > to ? null : [from, to];
}

function parseField(field: string, spec: FieldSpec): number[] | null {
	const values = new Set<number>();
	for (const part of field.split(",")) {
		const slash = part.indexOf("/");
		const body = slash < 0 ? part : part.slice(0, slash);
		const stepText = slash < 0 ? "1" : part.slice(slash + 1);
		const step = NUMBER.test(stepText) ? Number(stepText) : 0;
		const range = rangeOf(body, spec);
		// A step needs a range to walk: "5/10" is not accepted.
		const single = body !== "*" && !body.includes("-");
		if (!range || step < 1 || (slash >= 0 && single)) {
			return null;
		}
		const [low, high] = range;
		for (let value = low; value <= high; value += step) {
			values.add(value);
		}
	}
	return [...values].sort((a, b) => a - b);
}

/** A 5-field cron expression as sets of values, or null when it is not one we can read. */
export function parseCron(expression: string): ParsedCron | null {
	const fields = expression.trim().split(WHITESPACE);
	if (fields.length !== 5) {
		return null;
	}
	const parsed: number[][] = [];
	for (const [index, field] of fields.entries()) {
		const spec = FIELDS[index];
		const values = spec ? parseField(field, spec) : null;
		if (!values || values.length === 0) {
			return null;
		}
		parsed.push(values);
	}
	const [minutes, hours, daysOfMonth, months, daysOfWeek] = parsed as [
		number[],
		number[],
		number[],
		number[],
		number[],
	];
	const domAny = fields[2] === "*";
	const dowAny = fields[4] === "*";
	return {
		dayEither: !(domAny || dowAny),
		daysOfMonth: new Set(daysOfMonth),
		daysOfWeek: new Set(daysOfWeek.map((day) => day % 7)),
		domAny,
		dowAny,
		hours,
		minutes,
		months: new Set(months),
	};
}

interface WallClock {
	day: number;
	hour: number;
	minute: number;
	month: number;
	year: number;
}

function zoneFormatter(timeZone: string): Intl.DateTimeFormat {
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

function wallClock(formatter: Intl.DateTimeFormat, instant: number): WallClock {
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
 * The instant a wall-clock time happens in a zone, or null for a time the
 * zone skips (the hour lost when clocks go forward).
 */
function instantOf(
	formatter: Intl.DateTimeFormat,
	clock: WallClock
): number | null {
	const target = asUtc(clock);
	let guess = target;
	for (let pass = 0; pass < 3; pass += 1) {
		const drift = asUtc(wallClock(formatter, guess)) - target;
		if (drift === 0) {
			return guess;
		}
		guess -= drift;
	}
	return asUtc(wallClock(formatter, guess)) === target ? guess : null;
}

function dayMatches(cron: ParsedCron, clock: WallClock): boolean {
	if (!cron.months.has(clock.month)) {
		return false;
	}
	const weekday = new Date(
		Date.UTC(clock.year, clock.month - 1, clock.day)
	).getUTCDay();
	const dom = cron.daysOfMonth.has(clock.day);
	const dow = cron.daysOfWeek.has(weekday);
	if (cron.dayEither) {
		return dom || dow;
	}
	return (cron.domAny || dom) && (cron.dowAny || dow);
}

/** Days looked ahead before giving up (covers "29 February"). */
const HORIZON_DAYS = 366 * 5;

/**
 * The next `count` times a cron expression fires in a time zone, after
 * `from`. Null when the expression or the zone cannot be read; an empty
 * list when it never fires.
 */
export function nextCronRuns(
	expression: string,
	timeZone: string,
	from: number = Date.now(),
	count = 5
): Date[] | null {
	const cron = parseCron(expression);
	if (!cron) {
		return null;
	}
	let formatter: Intl.DateTimeFormat;
	try {
		formatter = zoneFormatter(timeZone);
	} catch {
		return null;
	}
	const start = wallClock(formatter, from);
	const runs: Date[] = [];
	for (
		let offset = 0;
		offset < HORIZON_DAYS && runs.length < count;
		offset += 1
	) {
		const date = new Date(
			Date.UTC(start.year, start.month - 1, start.day + offset)
		);
		const day: WallClock = {
			day: date.getUTCDate(),
			hour: 0,
			minute: 0,
			month: date.getUTCMonth() + 1,
			year: date.getUTCFullYear(),
		};
		if (!dayMatches(cron, day)) {
			continue;
		}
		for (const hour of cron.hours) {
			for (const minute of cron.minutes) {
				const instant = instantOf(formatter, { ...day, hour, minute });
				const last = runs.at(-1)?.getTime() ?? from;
				if (instant !== null && instant > last && runs.length < count) {
					runs.push(new Date(instant));
				}
			}
		}
	}
	return runs;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function plural(count: number, unit: string): string {
	return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** How far away a coming moment is: "in 12 minutes", "in 3 hours", "in 2 days". */
export function untilInWords(target: number, now: number = Date.now()): string {
	const span = target - now;
	if (span < MINUTE) {
		return "any moment now";
	}
	if (span < HOUR) {
		return `in ${plural(Math.round(span / MINUTE), "minute")}`;
	}
	if (span < DAY) {
		const hours = Math.floor(span / HOUR);
		const minutes = Math.round((span - hours * HOUR) / MINUTE);
		// Close to a whole hour reads better without the minutes.
		if (hours >= 6 || minutes === 0) {
			return `in ${plural(Math.round(span / HOUR), "hour")}`;
		}
		return `in ${plural(hours, "hour")} ${minutes} min`;
	}
	return `in ${plural(Math.round(span / DAY), "day")}`;
}

function dayKey(formatter: Intl.DateTimeFormat, instant: number): number {
	const clock = wallClock(formatter, instant);
	return Date.UTC(clock.year, clock.month - 1, clock.day);
}

/**
 * A moment as a person says it, in a time zone: "Today 04:00",
 * "Tomorrow 04:00", "Mon 30 Nov, 04:00" (the year only when it differs).
 */
export function formatRunTime(
	instant: number,
	timeZone: string,
	now: number = Date.now()
): string {
	let formatter: Intl.DateTimeFormat;
	try {
		formatter = zoneFormatter(timeZone);
	} catch {
		return new Date(instant).toISOString();
	}
	const time = new Intl.DateTimeFormat("en-GB", {
		hour: "2-digit",
		hourCycle: "h23",
		minute: "2-digit",
		timeZone,
	}).format(new Date(instant));
	const days = Math.round(
		(dayKey(formatter, instant) - dayKey(formatter, now)) / DAY
	);
	if (days === 0) {
		return `Today ${time}`;
	}
	if (days === 1) {
		return `Tomorrow ${time}`;
	}
	if (days === -1) {
		return `Yesterday ${time}`;
	}
	const sameYear =
		wallClock(formatter, instant).year === wallClock(formatter, now).year;
	const date = new Intl.DateTimeFormat("en-GB", {
		day: "numeric",
		month: "short",
		timeZone,
		weekday: "short",
		year: sameYear ? undefined : "numeric",
	})
		.format(new Date(instant))
		.replace(",", "");
	return `${date}, ${time}`;
}

export interface NextRunText {
	/** "in 3 hours" */
	relative: string;
	/** "Today 04:00", in the viewer's own time zone. */
	when: string;
	/**
	 * The same moment on the schedule's own clock, when that differs from
	 * the viewer's: "Tomorrow 04:00 in Europe/Berlin".
	 */
	zoned: string | null;
}

/** The next run of a schedule in plain words; null when it has none (paused). */
export function nextRunText(
	nextRunAt: string | null,
	scheduleZone: string,
	viewerZone: string,
	now: number = Date.now()
): NextRunText | null {
	const instant = nextRunAt ? Date.parse(nextRunAt) : Number.NaN;
	if (Number.isNaN(instant)) {
		return null;
	}
	const when = formatRunTime(instant, viewerZone, now);
	const inZone = formatRunTime(instant, scheduleZone, now);
	return {
		relative: untilInWords(instant, now),
		when,
		zoned:
			inZone === when
				? null
				: `${inZone} in ${scheduleZone.replaceAll("_", " ")}`,
	};
}

/**
 * Schedules matching every word of the search: name, what it does, when it
 * runs (in words and as cron), who made it, and "paused" or "enabled".
 */
export function filterSchedules(
	schedules: readonly ScheduleDto[],
	query: string
): ScheduleDto[] {
	const words = query.trim().toLowerCase().split(WHITESPACE).filter(Boolean);
	if (words.length === 0) {
		return [...schedules];
	}
	return schedules.filter((schedule) => {
		const haystack = [
			schedule.name,
			schedule.cron,
			describeCron(schedule.cron) ?? "",
			schedule.timezone.replaceAll("_", " "),
			schedule.createdBy?.name ?? "",
			schedule.enabled ? "enabled on" : "paused off disabled",
			schedule.lastRun?.status ?? "never run",
			...schedule.steps.map(stepSummary),
		]
			.join("\n")
			.toLowerCase();
		return words.every((word) => haystack.includes(word));
	});
}

const NAME_MAX = 64;
const COPY_SUFFIX = / copy(?: \d+)?$/;

/** "Nightly restart copy", then "copy 2", "copy 3": a name not in use, within 64 characters. */
export function duplicateName(name: string, taken: readonly string[]): string {
	const used = new Set(taken.map((other) => other.trim().toLowerCase()));
	const base = name.trim().replace(COPY_SUFFIX, "");
	for (let n = 1; n < 1000; n += 1) {
		const suffix = n === 1 ? " copy" : ` copy ${n}`;
		const candidate = `${base.slice(0, NAME_MAX - suffix.length).trimEnd()}${suffix}`;
		if (!used.has(candidate.toLowerCase())) {
			return candidate;
		}
	}
	return `${base.slice(0, NAME_MAX - 5)} copy`;
}

/**
 * The input that creates a copy of a schedule. The copy starts paused, so
 * the same steps never run twice at the same minute by accident.
 */
export function duplicateScheduleInput(
	schedule: ScheduleDto,
	existing: readonly ScheduleDto[]
): CreateScheduleInput {
	return {
		cron: schedule.cron,
		enabled: false,
		name: duplicateName(
			schedule.name,
			existing.map((other) => other.name)
		),
		onlyWhenEmpty: schedule.onlyWhenEmpty,
		steps: schedule.steps.map((step) => ({ ...step })),
		timezone: schedule.timezone,
		...(schedule.trigger ? { trigger: schedule.trigger } : {}),
	};
}

/** Soonest next run first; paused schedules last, then by name. */
export function sortByNextRun(
	schedules: readonly ScheduleDto[]
): ScheduleDto[] {
	return schedules.toSorted((a, b) => {
		const left = a.enabled && a.nextRunAt ? a.nextRunAt : "￿";
		const right = b.enabled && b.nextRunAt ? b.nextRunAt : "￿";
		return left.localeCompare(right) || a.name.localeCompare(b.name);
	});
}
