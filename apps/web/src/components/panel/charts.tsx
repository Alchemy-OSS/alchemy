"use client";

import { cn } from "@alchemy/ui/lib/utils";
import { useCallback, useId, useMemo } from "react";

import { clampPercent } from "@/lib/panel/format";
import { bucketAt, type RangeTick } from "@/lib/panel/metrics-buckets";
import {
	bucketX,
	HISTORY_VIEW_WIDTH,
	historyLine,
	historyY,
	peakBand,
} from "@/lib/panel/metrics-chart";

const VIEW_WIDTH = 100;

function buildPath(values: number[], max: number, height: number) {
	if (values.length === 0) {
		return { area: "", line: "" };
	}
	const safeMax = max > 0 ? max : 1;
	const series =
		values.length === 1 ? [values[0] ?? 0, values[0] ?? 0] : values;
	const step = VIEW_WIDTH / (series.length - 1);
	const coords = series.map((value, index) => {
		const ratio = Math.min(1, Math.max(0, value / safeMax));
		// Keep a 1px margin so the stroke is not clipped at the edges.
		const y = height - 1 - ratio * (height - 2);
		return [index * step, y] as const;
	});
	const line = coords
		.map(
			([x, y], index) =>
				`${index === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`
		)
		.join(" ");
	const area = `${line} L${VIEW_WIDTH},${height} L0,${height} Z`;
	return { area, line };
}

/**
 * Lightweight responsive area chart (inline SVG, no chart dependency).
 * Color comes from `currentColor`, so set it with a text-* class.
 */
export function AreaChart({
	values,
	max,
	height = 40,
	className,
	label,
	secondary,
}: {
	values: number[];
	/** Y-axis maximum; defaults to the largest value. */
	max?: number;
	height?: number;
	className?: string;
	/** Accessible description of the chart. */
	label: string;
	/** Optional second series drawn as a dashed line (e.g. network TX). */
	secondary?: number[];
}) {
	const gradientId = useId();
	const top = max ?? Math.max(1, ...values, ...(secondary ?? []));
	const primary = buildPath(values, top, height);
	const second = secondary ? buildPath(secondary, top, height) : null;
	return (
		<svg
			aria-label={label}
			className={cn("block w-full overflow-visible", className)}
			preserveAspectRatio="none"
			role="img"
			style={{ height }}
			viewBox={`0 0 ${VIEW_WIDTH} ${height}`}
		>
			<defs>
				<linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
					<stop offset="0%" stopColor="currentColor" stopOpacity="0.08" />
					<stop offset="100%" stopColor="currentColor" stopOpacity="0" />
				</linearGradient>
			</defs>
			<line
				stroke="currentColor"
				strokeOpacity="0.12"
				vectorEffect="non-scaling-stroke"
				x1="0"
				x2={VIEW_WIDTH}
				y1={height - 0.5}
				y2={height - 0.5}
			/>
			{primary.area ? (
				<>
					<path d={primary.area} fill={`url(#${gradientId})`} />
					<path
						d={primary.line}
						fill="none"
						stroke="currentColor"
						strokeLinejoin="round"
						strokeWidth="1.5"
						vectorEffect="non-scaling-stroke"
					/>
				</>
			) : null}
			{second?.line ? (
				<path
					d={second.line}
					fill="none"
					stroke="currentColor"
					strokeDasharray="3 3"
					strokeOpacity="0.6"
					strokeWidth="1.25"
					vectorEffect="non-scaling-stroke"
				/>
			) : null}
		</svg>
	);
}

/** Thin horizontal usage bar with tone by threshold. */
export function MeterBar({
	percent,
	className,
}: {
	percent: number;
	className?: string;
}) {
	const value = clampPercent(percent);
	// Red only when actually full (over quota); amber when nearly there.
	let tone = "bg-foreground";
	if (percent >= 100) {
		tone = "bg-destructive";
	} else if (percent >= 90) {
		tone = "bg-warning";
	}
	return (
		<div
			aria-valuemax={100}
			aria-valuemin={0}
			aria-valuenow={Math.round(value)}
			className={cn(
				"h-1 w-full overflow-hidden rounded-full bg-muted",
				className
			)}
			role="progressbar"
		>
			<div
				className={cn(
					"h-full rounded-full transition-[width] duration-500",
					tone
				)}
				style={{ width: `${value}%` }}
			/>
		</div>
	);
}

/** A time mark this close to either edge would run out of the chart. */
const EDGE_TICK_FRACTION = 0.06;

function HistoryGrid({
	height,
	ticks,
}: {
	height: number;
	ticks: readonly RangeTick[];
}) {
	return (
		<>
			{ticks.map((tick) => (
				<line
					key={tick.fraction}
					stroke="currentColor"
					strokeOpacity="0.07"
					vectorEffect="non-scaling-stroke"
					x1={tick.fraction * HISTORY_VIEW_WIDTH}
					x2={tick.fraction * HISTORY_VIEW_WIDTH}
					y1="0"
					y2={height}
				/>
			))}
			<line
				stroke="currentColor"
				strokeDasharray="2 4"
				strokeOpacity="0.1"
				vectorEffect="non-scaling-stroke"
				x1="0"
				x2={HISTORY_VIEW_WIDTH}
				y1={height / 2}
				y2={height / 2}
			/>
			<line
				stroke="currentColor"
				strokeOpacity="0.16"
				vectorEffect="non-scaling-stroke"
				x1="0"
				x2={HISTORY_VIEW_WIDTH}
				y1={height - 0.5}
				y2={height - 0.5}
			/>
		</>
	);
}

/** Time marks under the chart, or the pointed bucket's own time. */
function HistoryAxis({
	fraction,
	hoverLabel,
	ticks,
}: {
	fraction: number | null;
	hoverLabel: string | null;
	ticks: readonly RangeTick[];
}) {
	if (fraction !== null && hoverLabel) {
		// Hang the label off the side with room, so it never leaves the chart.
		const side =
			fraction < 0.5
				? { left: `${fraction * 100}%` }
				: { right: `${(1 - fraction) * 100}%` };
		return (
			<div className="relative mt-1.5 h-4 text-[11px] tabular-nums">
				<span
					className="absolute top-0 whitespace-nowrap text-foreground"
					style={side}
				>
					{hoverLabel}
				</span>
			</div>
		);
	}
	return (
		<div
			aria-hidden
			className="relative mt-1.5 h-4 text-[11px] text-muted-foreground tabular-nums"
		>
			{ticks
				.filter(
					(tick) =>
						tick.fraction >= EDGE_TICK_FRACTION &&
						tick.fraction <= 1 - EDGE_TICK_FRACTION
				)
				.map((tick) => (
					<span
						className="absolute top-0 -translate-x-1/2 whitespace-nowrap"
						key={tick.fraction}
						style={{ left: `${tick.fraction * 100}%` }}
					>
						{tick.label}
					</span>
				))}
		</div>
	);
}

function nextHoverIndex(
	key: string,
	current: number | null,
	count: number
): number | null | undefined {
	const from = current ?? count - 1;
	switch (key) {
		case "ArrowLeft":
			return Math.max(0, from - 1);
		case "ArrowRight":
			return Math.min(count - 1, from + 1);
		case "Home":
			return 0;
		case "End":
			return count - 1;
		case "Escape":
			return null;
		default:
			return;
	}
}

/** A point in the view box as a position over the chart box. */
function placeAt(x: number, y: number, height: number) {
	return {
		left: `${(x / HISTORY_VIEW_WIDTH) * 100}%`,
		top: `${(y / height) * 100}%`,
	};
}

/**
 * Usage history chart (v4 F11): a smooth line of each time bucket's average
 * in the chart colour, with a soft fill under it. Behind it either a faint
 * band up to each bucket's peak, or another series as a grey line (network
 * sent). While the server was asleep or off the line runs on as a dashed line
 * along the floor, so a server that sleeps most of the week still reads as
 * one line. Pointing at the chart, or the arrow keys, picks a bucket; the
 * parent shows its values through `onHover`.
 */
export function HistoryChart({
	values,
	secondary,
	secondaryTone = "peak",
	top,
	height = 96,
	label,
	ticks,
	hoverIndex,
	hoverLabel,
	onHover,
	className,
}: {
	values: readonly (number | null)[];
	secondary?: readonly (number | null)[];
	/** "peak" draws a band up to each bucket's peak, "other" a grey line. */
	secondaryTone?: "other" | "peak";
	/** Y-axis maximum. */
	top: number;
	height?: number;
	label: string;
	ticks: readonly RangeTick[];
	hoverIndex: number | null;
	/** Time of the pointed bucket. */
	hoverLabel: string | null;
	onHover: (index: number | null) => void;
	className?: string;
}) {
	const gradientId = useId();
	const count = values.length;
	const index = hoverIndex !== null && hoverIndex < count ? hoverIndex : null;
	const fraction = index === null ? null : (index + 0.5) / count;

	const main = useMemo(
		() => historyLine(values, top, height),
		[values, top, height]
	);
	const band = useMemo(
		() =>
			secondary && secondaryTone === "peak"
				? peakBand(values, secondary, top, height)
				: "",
		[values, secondary, secondaryTone, top, height]
	);
	const other = useMemo(
		() =>
			secondary && secondaryTone === "other"
				? historyLine(secondary, top, height)
				: null,
		[secondary, secondaryTone, top, height]
	);

	const onPointerMove = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			const box = event.currentTarget.getBoundingClientRect();
			onHover(bucketAt((event.clientX - box.left) / box.width, count));
		},
		[count, onHover]
	);
	const clear = useCallback(() => onHover(null), [onHover]);
	const onKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLDivElement>) => {
			const next = nextHoverIndex(event.key, hoverIndex, count);
			if (next === undefined || count === 0) {
				return;
			}
			event.preventDefault();
			onHover(next);
		},
		[count, hoverIndex, onHover]
	);

	const pointedValue = index === null ? null : (values[index] ?? null);
	const pointedX =
		index === null ? 0 : bucketX(index, count, HISTORY_VIEW_WIDTH);
	const pointedY = historyY(pointedValue ?? 0, top, height);

	return (
		<div className={className}>
			<div
				aria-label={label}
				aria-valuemax={Math.max(0, count - 1)}
				aria-valuemin={0}
				aria-valuenow={index ?? Math.max(0, count - 1)}
				aria-valuetext={hoverLabel ?? "now"}
				className="relative cursor-crosshair touch-pan-y rounded-sm text-metric outline-none focus-visible:ring-2 focus-visible:ring-ring"
				onBlur={clear}
				onKeyDown={onKeyDown}
				onPointerDown={onPointerMove}
				onPointerLeave={clear}
				onPointerMove={onPointerMove}
				role="slider"
				style={{ height }}
				tabIndex={0}
			>
				<svg
					aria-hidden
					className="absolute inset-0 block size-full overflow-visible text-foreground"
					preserveAspectRatio="none"
					viewBox={`0 0 ${HISTORY_VIEW_WIDTH} ${height}`}
				>
					<HistoryGrid height={height} ticks={ticks} />
				</svg>
				<svg
					aria-hidden
					className="pointer-events-none absolute inset-0 block size-full overflow-visible"
					preserveAspectRatio="none"
					viewBox={`0 0 ${HISTORY_VIEW_WIDTH} ${height}`}
				>
					<defs>
						<linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
							<stop offset="0%" stopColor="currentColor" stopOpacity="0.2" />
							<stop offset="100%" stopColor="currentColor" stopOpacity="0" />
						</linearGradient>
					</defs>
					{band ? (
						<path d={band} fill="currentColor" fillOpacity="0.09" />
					) : null}
					{other?.line ? (
						<path
							className="text-muted-foreground"
							d={other.line}
							fill="none"
							stroke="currentColor"
							strokeLinecap="round"
							strokeLinejoin="round"
							strokeOpacity="0.7"
							strokeWidth="1.25"
							vectorEffect="non-scaling-stroke"
						/>
					) : null}
					{main.area ? (
						<path d={main.area} fill={`url(#${gradientId})`} />
					) : null}
					{main.idle ? (
						<path
							d={main.idle}
							fill="none"
							stroke="currentColor"
							strokeDasharray="2 4"
							strokeLinecap="round"
							strokeOpacity="0.45"
							strokeWidth="1.25"
							vectorEffect="non-scaling-stroke"
						/>
					) : null}
					{main.line ? (
						<path
							d={main.line}
							fill="none"
							stroke="currentColor"
							strokeLinecap="round"
							strokeLinejoin="round"
							strokeWidth="1.75"
							vectorEffect="non-scaling-stroke"
						/>
					) : null}
					{index === null ? null : (
						<line
							stroke="currentColor"
							strokeOpacity="0.35"
							vectorEffect="non-scaling-stroke"
							x1={pointedX}
							x2={pointedX}
							y1="0"
							y2={height}
						/>
					)}
				</svg>
				{/* Dots are HTML so the stretched SVG cannot squash them. */}
				{main.dots.map((dot) => (
					<span
						aria-hidden
						className="pointer-events-none absolute size-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-metric"
						key={dot.x}
						style={placeAt(dot.x, dot.y, height)}
					/>
				))}
				{index === null ? null : (
					<span
						aria-hidden
						className={cn(
							"pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background",
							pointedValue === null ? "bg-muted-foreground" : "bg-metric"
						)}
						style={placeAt(pointedX, pointedY, height)}
					/>
				)}
			</div>
			<HistoryAxis fraction={fraction} hoverLabel={hoverLabel} ticks={ticks} />
		</div>
	);
}
