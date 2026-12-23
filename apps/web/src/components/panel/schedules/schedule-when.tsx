"use client";

import { describeTrigger } from "@alchemy/shared/schedule-triggers";
import type { ScheduleDto } from "@alchemy/shared/schedules";
import { Button } from "@alchemy/ui/components/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@alchemy/ui/components/collapsible";
import { ChevronRight } from "lucide-react";

import { describeCron } from "@/lib/panel/cron";
import { nextRunText } from "@/lib/panel/schedules-pro";
import { useFormatDateTime, useViewerTimeZone } from "@/lib/viewer-time-zone";

import { NextRuns } from "./next-runs";

/**
 * When a schedule runs, for the schedule list (batch 2 triggers): the cron
 * summary as before, or one line for a trigger ("When the server starts",
 * "After 'Nightly backup' succeeds", "Once on 3 Dec at 18:00"), then the
 * next run for clock schedules and how many events were skipped.
 */
export function ScheduleWhen({
	creator,
	nameOf,
	now,
	schedule,
}: {
	creator: string | null;
	/** Name of another schedule of this server (for "After 'X' succeeds"). */
	nameOf: (id: string) => string | null;
	now: number;
	schedule: ScheduleDto;
}) {
	const zone = schedule.timezone.replaceAll("_", " ");
	const kind = schedule.trigger?.kind ?? "cron";
	const triggerLine = describeTrigger(
		schedule.trigger,
		nameOf,
		new Date().getFullYear()
	);
	return (
		<>
			{triggerLine ? (
				<p className="text-muted-foreground text-xs">
					{triggerLine}
					{kind === "once" ? ` · ${zone}` : null}
					{creator ? ` · ${creator}` : null}
				</p>
			) : (
				<CronLine creator={creator} cron={schedule.cron} zone={zone} />
			)}
			{kind === "cron" || kind === "once" ? (
				<NextRun now={now} schedule={schedule} upcoming={kind === "cron"} />
			) : null}
			{schedule.triggerDropped ? (
				<p className="text-muted-foreground text-xs">
					Skipped {schedule.triggerDropped} time
					{schedule.triggerDropped === 1 ? "" : "s"} because it came too soon
					after the last run or while it was running.
				</p>
			) : null}
		</>
	);
}

function CronLine({
	creator,
	cron,
	zone,
}: {
	creator: string | null;
	cron: string;
	zone: string;
}) {
	const summary = describeCron(cron);
	return (
		<p className="text-muted-foreground text-xs">
			{summary ?? <code className="font-sans">{cron}</code>}
			{summary ? (
				<code className="ml-1.5 font-sans text-[11px] opacity-70">{cron}</code>
			) : null}{" "}
			· {zone}
			{creator ? ` · ${creator}` : null}
		</p>
	);
}

/**
 * "Next run: in 3 hours · Today 04:00". With `upcoming` (clock schedules),
 * the runs after it are one click away; a once schedule has no runs after it.
 */
function NextRun({
	now,
	schedule,
	upcoming,
}: {
	now: number;
	schedule: ScheduleDto;
	upcoming: boolean;
}) {
	const formatDateTime = useFormatDateTime();
	const viewerZone = useViewerTimeZone();
	if (!schedule.enabled) {
		return (
			<p className="text-muted-foreground text-xs">
				Next run: <span className="text-foreground">paused</span>
			</p>
		);
	}
	const next = nextRunText(
		schedule.nextRunAt,
		schedule.timezone,
		viewerZone,
		now
	);
	if (!next) {
		return (
			<p className="text-muted-foreground text-xs">
				Next run: <span className="text-foreground">not planned</span>
			</p>
		);
	}
	const line = (
		<span>
			Next run:{" "}
			<span
				className="text-foreground"
				title={formatDateTime(schedule.nextRunAt)}
			>
				{next.relative}
			</span>{" "}
			· {next.when}
			{next.zoned ? ` your time (${next.zoned})` : ""}
		</span>
	);
	if (!upcoming) {
		return <p className="text-muted-foreground text-xs">{line}</p>;
	}
	return (
		<Collapsible>
			<p className="flex flex-wrap items-center gap-x-1.5 text-muted-foreground text-xs">
				{line}
				<CollapsibleTrigger
					render={
						<Button
							className="group/next h-6 px-1.5"
							size="xs"
							variant="ghost"
						/>
					}
				>
					<ChevronRight className="transition-transform group-data-[panel-open]/next:rotate-90" />
					Next 5 runs
				</CollapsibleTrigger>
			</p>
			<CollapsibleContent>
				<div className="mt-1.5 mb-1 rounded-md bg-background px-3 py-2">
					<NextRuns
						cron={schedule.cron}
						now={now}
						timezone={schedule.timezone}
					/>
				</div>
			</CollapsibleContent>
		</Collapsible>
	);
}
