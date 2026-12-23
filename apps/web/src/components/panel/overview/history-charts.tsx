"use client";

import type {
	MetricPoint,
	MetricSeries,
	MetricsResponse,
} from "@alchemy/shared/metrics";
import { useMemo, useState } from "react";

import { formatBytes } from "@/lib/panel/format";
import {
	formatMetricValue,
	latestValue,
	rangeCaption,
	seriesLine,
	seriesPeak,
} from "@/lib/panel/metrics";
import {
	bucketTimeLabel,
	columnGroupSize,
	mergeBuckets,
	pointedReading,
	type RangeTick,
	rangeTicks,
} from "@/lib/panel/metrics-buckets";
import { useViewerTimeZone } from "@/lib/viewer-time-zone";

import { HistoryChart } from "../charts";
import { usePanel } from "../panel-context";
import { ChartCard } from "./chart-card";

/** What the charts' pointer is on, shared by all four so they move together. */
interface ChartHover {
	index: number | null;
	onHover: (index: number | null) => void;
	ticks: readonly RangeTick[];
}

/** Short line swatch that says which line a number belongs to. */
function LineKey({ className }: { className: string }) {
	return (
		<span
			aria-hidden
			className={`mr-1.5 inline-block h-0.5 w-2.5 rounded-full align-middle ${className}`}
		/>
	);
}

type ChartColumns = Partial<Record<MetricSeries, MetricPoint[]>>;

function MetricChart({
	columns,
	data,
	hover,
	series,
	title,
	top,
	secondary,
	sub,
}: {
	/** The series joined into chart columns (`mergeBuckets`). */
	columns: ChartColumns;
	data: MetricsResponse;
	hover: ChartHover;
	series: MetricSeries;
	title: string;
	top: number;
	/** Draw another series as the grey line instead of this series' peak. */
	secondary?: MetricSeries;
	sub?: string;
}) {
	const timeZone = useViewerTimeZone();
	const points = data.series[series] ?? [];
	const bars = columns[series] ?? [];
	const others = secondary ? columns[secondary] : undefined;
	// With the pointer on the chart, the numbers above it are that moment's.
	const pointed = hover.index === null ? undefined : bars[hover.index];
	const reading = pointed
		? pointedReading(series, pointed, others?.[hover.index ?? 0])
		: null;
	const current = latestValue(points);
	const value = current === null ? "Off" : formatMetricValue(series, current);
	const resting =
		sub ?? `peak ${formatMetricValue(series, seriesPeak(points))}`;
	const subText = reading ? reading.sub : resting;
	return (
		<ChartCard
			sub={
				secondary ? (
					<>
						<LineKey className="bg-muted-foreground/70" />
						{subText}
					</>
				) : (
					subText
				)
			}
			title={title}
			value={reading ? reading.value : value}
		>
			<HistoryChart
				hoverIndex={hover.index}
				hoverLabel={
					pointed
						? bucketTimeLabel(pointed.t, data.range, undefined, timeZone)
						: null
				}
				label={`${title}, ${secondary ? "received and sent" : "average and peak"}, ${rangeCaption(data.range)} to now. Arrow keys read one moment at a time.`}
				onHover={hover.onHover}
				secondary={others ? seriesLine(others, "avg") : seriesLine(bars, "max")}
				secondaryTone={secondary ? "other" : "peak"}
				ticks={hover.ticks}
				top={Math.max(top, 1)}
				values={seriesLine(bars, "avg")}
			/>
		</ChartCard>
	);
}

/** The four charts. One pointer position drives all of them. */
export function MetricCharts({ data }: { data: MetricsResponse }) {
	const timeZone = useViewerTimeZone();
	const { plan } = usePanel();
	const [index, setIndex] = useState<number | null>(null);
	const columns = useMemo(() => {
		const size = columnGroupSize(
			(data.series.cpu ?? data.series.players ?? []).length
		);
		const merged: ChartColumns = {};
		for (const [name, points] of Object.entries(data.series)) {
			merged[name as MetricSeries] = mergeBuckets(points, size);
		}
		return merged;
	}, [data.series]);
	const buckets = columns.cpu ?? columns.players;
	const ticks = useMemo(
		() => rangeTicks(buckets, data.range, undefined, timeZone),
		[buckets, data.range, timeZone]
	);
	const hover: ChartHover = { index, onHover: setIndex, ticks };
	const memoryTop =
		data.limits.memoryLimitBytes ?? seriesPeak(data.series.memory);
	return (
		<div className="grid gap-x-8 gap-y-6 md:grid-cols-2 xl:grid-cols-4">
			<MetricChart
				columns={columns}
				data={data}
				hover={hover}
				series="cpu"
				title="CPU"
				top={Math.max(1, data.limits.vcpu || plan.vcpu) * 100}
			/>
			<MetricChart
				columns={columns}
				data={data}
				hover={hover}
				series="memory"
				sub={
					data.limits.memoryLimitBytes
						? `of ${formatBytes(data.limits.memoryLimitBytes)}`
						: undefined
				}
				title="Memory"
				top={memoryTop}
			/>
			<MetricChart
				columns={columns}
				data={data}
				hover={hover}
				series="players"
				title="Players"
				top={Math.max(1, seriesPeak(data.series.players))}
			/>
			<MetricChart
				columns={columns}
				data={data}
				hover={hover}
				secondary="netTx"
				series="netRx"
				sub={`sent ${formatBytes(latestValue(data.series.netTx) ?? 0)}`}
				title="Network in"
				top={Math.max(
					seriesPeak(data.series.netRx),
					seriesPeak(data.series.netTx)
				)}
			/>
		</div>
	);
}
