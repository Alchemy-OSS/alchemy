import type {
	MetricPoint,
	MetricSeries,
	MetricsRange,
} from "@alchemy/shared/metrics";

import { formatMetricValue } from "./metrics";

/**
 * The buckets of a metrics history chart: joining them into columns, finding
 * the one under the pointer, and their time labels and marks.
 */

/** Most columns a history chart draws; more buckets are joined to fit. */
export const MAX_CHART_COLUMNS = 56;

/** How many of the API's buckets go into one chart column. */
export function columnGroupSize(count: number): number {
	return Math.max(1, Math.ceil(count / MAX_CHART_COLUMNS));
}

/**
 * Joins every `size` buckets into one column, counted back from now so the
 * newest column is always whole: the average of the running buckets, the
 * highest peak, and the start time of the first bucket. A column with no
 * running bucket stays empty (asleep or off).
 */
export function mergeBuckets(
	points: readonly MetricPoint[] | undefined,
	size: number
): MetricPoint[] {
	const list = points ?? [];
	if (size <= 1) {
		return [...list];
	}
	const merged: MetricPoint[] = [];
	const lead = list.length % size;
	for (
		let start = lead === 0 ? 0 : lead - size;
		start < list.length;
		start += size
	) {
		const group = list.slice(Math.max(0, start), start + size);
		const avgs = group.flatMap((point) =>
			point.avg === null ? [] : [point.avg]
		);
		const maxes = group.flatMap((point) =>
			point.max === null ? [] : [point.max]
		);
		merged.push({
			avg:
				avgs.length === 0
					? null
					: avgs.reduce((a, b) => a + b, 0) / avgs.length,
			max: maxes.length === 0 ? null : Math.max(...maxes),
			t: group[0]?.t ?? "",
		});
	}
	return merged;
}

/** Which bucket a pointer at `fraction` (0 to 1) of the chart's width is over. */
export function bucketAt(fraction: number, count: number): number | null {
	if (count <= 0 || !Number.isFinite(fraction)) {
		return null;
	}
	return Math.min(count - 1, Math.max(0, Math.floor(fraction * count)));
}

interface ClockParts {
	day: string;
	hour: number;
	minute: number;
	month: string;
	weekday: string;
}

function clockParts(
	date: Date,
	locale: string | undefined,
	timeZone: string | undefined
): ClockParts {
	const parts = new Intl.DateTimeFormat(locale, {
		day: "numeric",
		hour: "2-digit",
		hourCycle: "h23",
		minute: "2-digit",
		month: "short",
		timeZone,
		weekday: "short",
	}).formatToParts(date);
	const get = (type: Intl.DateTimeFormatPartTypes) =>
		parts.find((part) => part.type === type)?.value ?? "";
	return {
		day: get("day"),
		hour: Number(get("hour")),
		minute: Number(get("minute")),
		month: get("month"),
		weekday: get("weekday"),
	};
}

function clockTime(parts: ClockParts): string {
	return `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}

/** When a bucket starts, as much as the range needs ("Sat 28 Nov, 21:00"). */
export function bucketTimeLabel(
	iso: string,
	range: MetricsRange,
	locale?: string,
	timeZone?: string
): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) {
		return "";
	}
	const parts = clockParts(date, locale, timeZone);
	if (range === "1h") {
		return clockTime(parts);
	}
	if (range === "24h") {
		return `${parts.weekday} ${clockTime(parts)}`;
	}
	return `${parts.weekday} ${parts.day} ${parts.month}, ${clockTime(parts)}`;
}

export interface RangeTick {
	/** Position along the chart, 0 (start of the range) to 1 (now). */
	fraction: number;
	label: string;
}

const QUARTER_HOUR = 15;
const HOURS_PER_TICK = 6;
const DAYS_PER_TICK = 7;
/** Weekly marks sit this many days back from the newest day, clear of the edges. */
const WEEK_TICK_OFFSET = 3;

/**
 * The step of the clock a bucket falls in, and its label. A mark is drawn
 * where the step changes from one bucket to the next, so it also works when
 * buckets do not start on a round local time (six-hour buckets, or a time
 * zone half an hour off).
 */
function tickStep(
	parts: ClockParts,
	range: MetricsRange
): { key: string; label: string } {
	if (range === "1h") {
		const minute = Math.floor(parts.minute / QUARTER_HOUR) * QUARTER_HOUR;
		const label = clockTime({ ...parts, minute });
		return { key: label, label };
	}
	if (range === "24h") {
		const hour = Math.floor(parts.hour / HOURS_PER_TICK) * HOURS_PER_TICK;
		const label = clockTime({ ...parts, hour, minute: 0 });
		return { key: `${parts.day} ${label}`, label };
	}
	const day = `${parts.day} ${parts.month}`;
	return { key: day, label: range === "7d" ? parts.weekday : day };
}

/**
 * Time marks under a history chart, in the reader's own time zone: quarter
 * hours (1h), every six hours (24h), each day (7d), each week (30d).
 */
export function rangeTicks(
	points: readonly { t: string }[] | undefined,
	range: MetricsRange,
	locale?: string,
	timeZone?: string
): RangeTick[] {
	const list = points ?? [];
	const ticks: RangeTick[] = [];
	let previous: string | null = null;
	for (const [index, point] of list.entries()) {
		const date = new Date(point.t);
		if (Number.isNaN(date.getTime())) {
			continue;
		}
		const step = tickStep(clockParts(date, locale, timeZone), range);
		if (previous !== null && step.key !== previous) {
			ticks.push({ fraction: index / list.length, label: step.label });
		}
		previous = step.key;
	}
	if (range !== "30d") {
		return ticks;
	}
	return ticks.filter(
		(_, index) =>
			(ticks.length - 1 - index) % DAYS_PER_TICK === WEEK_TICK_OFFSET
	);
}

/**
 * The numbers above a chart while the pointer is on one bucket: its average
 * and its peak (or, for network, what was sent). An empty bucket means the
 * server was not running.
 */
export function pointedReading(
	series: MetricSeries,
	point: MetricPoint,
	other?: MetricPoint
): { sub: string; value: string } {
	if (point.avg === null) {
		return { sub: "asleep or stopped", value: "Off" };
	}
	const value = formatMetricValue(series, point.avg);
	if (other) {
		return { sub: `sent ${formatMetricValue(series, other.avg ?? 0)}`, value };
	}
	return {
		sub: `peak ${formatMetricValue(series, point.max ?? point.avg)}`,
		value,
	};
}
