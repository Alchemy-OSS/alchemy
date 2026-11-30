"use client";

import type { MetricSeries, MetricsRange } from "@alchemy/shared/metrics";
import { Button } from "@alchemy/ui/components/button";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { Route } from "next";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";

import { ApiRequestError, api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatBytes, formatPercent, formatRate } from "@/lib/panel/format";
import {
	hasEnoughSamples,
	METRICS_RANGE_OPTIONS,
	METRICS_RANGE_PARAM,
	metricsRefetchInterval,
	parseMetricsRange,
} from "@/lib/panel/metrics";
import { panelKeys } from "@/lib/panel/queries";
import { useServerSocket } from "@/lib/panel/use-server-socket";

import { AreaChart } from "../charts";
import { usePanel } from "../panel-context";
import { ChartCard } from "./chart-card";
import { MetricCharts } from "./history-charts";
import { MetricsInsightCards } from "./metrics-insights";

const REQUESTED_SERIES: readonly MetricSeries[] = [
	"cpu",
	"memory",
	"players",
	"netRx",
	"netTx",
];

/** Live charts from the socket's stats frames (older APIs without /metrics). */
export function LiveCharts() {
	const { plan } = usePanel();
	const { stats, statsHistory } = useServerSocket();
	const cpuMax = Math.max(1, plan.vcpu) * 100;
	const last = statsHistory.at(-1);
	return (
		<div className="grid gap-x-8 gap-y-6 md:grid-cols-3">
			<ChartCard
				sub={`${plan.vcpu} vCPU`}
				title="CPU"
				value={stats ? formatPercent(stats.cpuPercent) : "—"}
			>
				<AreaChart
					className="text-foreground"
					label="CPU usage over the last minutes"
					max={cpuMax}
					values={statsHistory.map((p) => p.cpuPercent)}
				/>
			</ChartCard>
			<ChartCard
				sub={stats ? `of ${formatBytes(stats.memoryLimitBytes)}` : undefined}
				title="Memory"
				value={stats ? formatBytes(stats.memoryBytes) : "—"}
			>
				<AreaChart
					className="text-muted-foreground"
					label="Memory usage over the last minutes"
					max={100}
					values={statsHistory.map((p) => p.memoryPercent)}
				/>
			</ChartCard>
			<ChartCard
				sub={last ? `↑ ${formatRate(last.netTxRate)}` : undefined}
				title="Network"
				value={last ? `↓ ${formatRate(last.netRxRate)}` : "—"}
			>
				<AreaChart
					className="text-foreground/70"
					label="Network receive (solid) and transmit (dashed) rate"
					secondary={statsHistory.map((p) => p.netTxRate)}
					values={statsHistory.map((p) => p.netRxRate)}
				/>
			</ChartCard>
		</div>
	);
}

function RangePicker({
	range,
	onChange,
}: {
	range: MetricsRange;
	onChange: (range: MetricsRange) => void;
}) {
	return (
		<fieldset className="flex gap-0.5">
			<legend className="sr-only">Time range</legend>
			{METRICS_RANGE_OPTIONS.map((option) => (
				<RangeButton
					active={option.value === range}
					key={option.value}
					label={option.label}
					onChange={onChange}
					value={option.value}
				/>
			))}
		</fieldset>
	);
}

function RangeButton({
	active,
	label,
	value,
	onChange,
}: {
	active: boolean;
	label: string;
	value: MetricsRange;
	onChange: (range: MetricsRange) => void;
}) {
	const onClick = useCallback(() => onChange(value), [onChange, value]);
	return (
		<Button
			aria-pressed={active}
			className="tabular-nums"
			onClick={onClick}
			size="xs"
			variant={active ? "secondary" : "ghost"}
		>
			{label}
		</Button>
	);
}

function isMissingEndpoint(error: unknown): boolean {
	return (
		error instanceof ApiRequestError &&
		(error.status === 404 || error.status === 501)
	);
}

/**
 * Metrics history on Overview (v4 F11): 1h/24h/7d/30d (in the URL as
 * `?range=`), monochrome charts, upgrade and quiet-hours suggestions. Falls
 * back to the live socket charts on APIs without `/metrics`.
 */
export function MetricsSection({ live }: { live: boolean }) {
	const { server } = usePanel();
	const router = useRouter();
	const pathname = usePathname();
	const searchParams = useSearchParams();
	const range = parseMetricsRange(searchParams.get(METRICS_RANGE_PARAM));
	const query = useQuery({
		placeholderData: keepPreviousData,
		queryFn: () => api.metrics(server.id, range, REQUESTED_SERIES),
		queryKey: panelKeys.metrics(server.id, range),
		refetchInterval: live ? metricsRefetchInterval(range) : false,
		refetchIntervalInBackground: false,
		retry: (count, error) => !isMissingEndpoint(error) && count < 2,
		staleTime: 30_000,
	});
	const setRange = useCallback(
		(next: MetricsRange) => {
			const params = new URLSearchParams(searchParams.toString());
			params.set(METRICS_RANGE_PARAM, next);
			router.replace(`${pathname}?${params.toString()}` as Route, {
				scroll: false,
			});
		},
		[pathname, router, searchParams]
	);

	if (isMissingEndpoint(query.error)) {
		return live ? <LiveCharts /> : null;
	}
	const { data } = query;
	let charts: React.ReactNode;
	if (query.isPending) {
		charts = (
			<div className="grid gap-x-8 gap-y-6 md:grid-cols-2 xl:grid-cols-4">
				{["cpu", "memory", "players", "network"].map((key) => (
					<Skeleton className="h-32 rounded-md" key={key} />
				))}
			</div>
		);
	} else if (!data) {
		charts = (
			<p className="text-muted-foreground text-sm">
				Couldn't load metrics: {errorMessage(query.error)}
			</p>
		);
	} else if (hasEnoughSamples(data.sampleCount)) {
		// While another range loads, the charts of the last one stay, dimmed.
		charts = (
			<div
				className={
					query.isPlaceholderData
						? "opacity-50 transition-opacity"
						: "transition-opacity"
				}
			>
				<MetricCharts data={data} key={data.range} />
			</div>
		);
	} else {
		charts = (
			<p className="text-muted-foreground text-sm">
				Charts appear once the server has been running for a few minutes.
			</p>
		);
	}

	return (
		<section aria-labelledby="metrics-heading" className="grid gap-4">
			<div className="flex items-center justify-between gap-3">
				<h2 className="font-medium text-sm" id="metrics-heading">
					Metrics
				</h2>
				<RangePicker onChange={setRange} range={range} />
			</div>
			{charts}
			{data ? <MetricsInsightCards insights={data.insights} /> : null}
		</section>
	);
}
