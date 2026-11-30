/** Drawing maths of the metrics history line charts: points, paths, bands. */

/** Width of the history charts' drawing space; the SVG stretches to fit. */
export const HISTORY_VIEW_WIDTH = 100;

/** One drawn point of a history line, in the chart's view box. */
export interface LinePoint {
	x: number;
	y: number;
}

export interface HistoryLine {
	/** Soft fill under the running stretches. */
	area: string;
	/** Running stretches of a single bucket, drawn as a dot (too short for a line). */
	dots: LinePoint[];
	/** Dashed line along the floor while the server was asleep or off. */
	idle: string;
	/** The running stretches. */
	line: string;
}

/** Centre of bucket `index` of `count` across the view box. */
export function bucketX(index: number, count: number, width: number): number {
	return ((index + 0.5) / count) * width;
}

export function historyY(value: number, top: number, height: number): number {
	const ratio = Math.min(1, Math.max(0, value / Math.max(top, 1)));
	// Keep a 1-unit margin so the stroke is not clipped at the edges.
	return height - 1 - ratio * (height - 2);
}

const fmt = (n: number) => Number(n.toFixed(2)).toString();

/**
 * A smooth path through `points` that never overshoots them (monotone cubic,
 * Fritsch-Carlson), so a spike to 100% never draws above 100%. `move` starts
 * a new sub-path; otherwise it continues from the current point.
 */
export function smoothPath(points: readonly LinePoint[], move = true): string {
	if (points.length === 0) {
		return "";
	}
	const first = points[0] as LinePoint;
	const head = `${move ? "M" : "L"}${fmt(first.x)},${fmt(first.y)}`;
	if (points.length === 1) {
		return head;
	}
	const n = points.length;
	const slopes: number[] = [];
	for (let i = 0; i < n - 1; i += 1) {
		const a = points[i] as LinePoint;
		const b = points[i + 1] as LinePoint;
		slopes.push((b.y - a.y) / (b.x - a.x || 1));
	}
	const tangents = points.map((_, i) => {
		if (i === 0) {
			return slopes[0] as number;
		}
		if (i === n - 1) {
			return slopes[n - 2] as number;
		}
		const left = slopes[i - 1] as number;
		const right = slopes[i] as number;
		return left * right <= 0 ? 0 : (2 * left * right) / (left + right);
	});
	let path = head;
	for (let i = 0; i < n - 1; i += 1) {
		const a = points[i] as LinePoint;
		const b = points[i + 1] as LinePoint;
		const third = (b.x - a.x) / 3;
		const c1y = a.y + (tangents[i] as number) * third;
		const c2y = b.y - (tangents[i + 1] as number) * third;
		path += ` C${fmt(a.x + third)},${fmt(c1y)} ${fmt(b.x - third)},${fmt(c2y)} ${fmt(b.x)},${fmt(b.y)}`;
	}
	return path;
}

/** Runs of consecutive running buckets, as indexes. */
export function runningRuns(values: readonly (number | null)[]): number[][] {
	const runs: number[][] = [];
	let run: number[] = [];
	for (const [index, value] of values.entries()) {
		if (value === null) {
			if (run.length > 0) {
				runs.push(run);
				run = [];
			}
		} else {
			run.push(index);
		}
	}
	if (run.length > 0) {
		runs.push(run);
	}
	return runs;
}

/**
 * Time asleep or off: from each run's end down to the floor, along it, and up
 * into the next run. Leading and trailing idle time runs from or to the edge.
 */
function idlePath(
	runs: readonly number[][],
	count: number,
	point: (index: number) => LinePoint,
	floor: number,
	width: number
): string {
	if (count === 0) {
		return "";
	}
	if (runs.length === 0) {
		return `M0,${fmt(floor)} L${fmt(width)},${fmt(floor)}`;
	}
	const pieces: string[] = [];
	const firstStart = runs[0]?.[0] ?? 0;
	if (firstStart > 0) {
		const into = point(firstStart);
		pieces.push(
			`M0,${fmt(floor)} L${fmt(bucketX(firstStart - 1, count, width))},${fmt(floor)} L${fmt(into.x)},${fmt(into.y)}`
		);
	}
	for (const [i, run] of runs.entries()) {
		const end = run.at(-1) as number;
		const next = runs[i + 1];
		const gapEnd = next ? (next[0] as number) : count;
		if (gapEnd - end <= 1) {
			continue;
		}
		const from = point(end);
		const down = `M${fmt(from.x)},${fmt(from.y)} L${fmt(bucketX(end + 1, count, width))},${fmt(floor)}`;
		if (next) {
			const into = point(next[0] as number);
			pieces.push(
				`${down} L${fmt(bucketX(gapEnd - 1, count, width))},${fmt(floor)} L${fmt(into.x)},${fmt(into.y)}`
			);
		} else {
			pieces.push(`${down} L${fmt(width)},${fmt(floor)}`);
		}
	}
	return pieces.join(" ");
}

/**
 * The paths of a history line chart. Running stretches are a smooth line
 * with a fill under it; time asleep or off is a dashed line on the floor
 * joining them, so a server that sleeps most of the week still reads as one
 * line rather than stray pieces.
 */
export function historyLine(
	values: readonly (number | null)[],
	top: number,
	height: number,
	width = HISTORY_VIEW_WIDTH
): HistoryLine {
	const count = values.length;
	const point = (index: number): LinePoint => ({
		x: bucketX(index, count, width),
		y: historyY(values[index] ?? 0, top, height),
	});
	const runs = runningRuns(values);
	let line = "";
	let area = "";
	const dots: LinePoint[] = [];
	for (const run of runs) {
		const points = run.map(point);
		if (points.length === 1) {
			dots.push(points[0] as LinePoint);
			continue;
		}
		const path = smoothPath(points);
		const first = points[0] as LinePoint;
		const last = points.at(-1) as LinePoint;
		line += `${line ? " " : ""}${path}`;
		area += `${area ? " " : ""}${path} L${fmt(last.x)},${fmt(height)} L${fmt(first.x)},${fmt(height)} Z`;
	}
	const idle = idlePath(runs, count, point, height - 1, width);
	return { area, dots, idle, line };
}

/**
 * A band from each running bucket's average up to its peak, so the peak
 * reads as a soft halo above the line rather than a second line.
 */
export function peakBand(
	averages: readonly (number | null)[],
	peaks: readonly (number | null)[],
	top: number,
	height: number,
	width = HISTORY_VIEW_WIDTH
): string {
	const count = averages.length;
	let band = "";
	for (const run of runningRuns(averages)) {
		if (run.length < 2) {
			continue;
		}
		const upper = run.map((index) => ({
			x: bucketX(index, count, width),
			y: historyY(
				Math.max(peaks[index] ?? 0, averages[index] ?? 0),
				top,
				height
			),
		}));
		const lower = run
			.map((index) => ({
				x: bucketX(index, count, width),
				y: historyY(averages[index] ?? 0, top, height),
			}))
			.reverse();
		band += `${band ? " " : ""}${smoothPath(upper)} ${smoothPath(lower, false)} Z`;
	}
	return band;
}
