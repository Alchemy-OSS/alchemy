"use client";

import type { ScheduleDto } from "@alchemy/shared/schedules";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@alchemy/ui/components/collapsible";
import { ChevronRight, Loader2 } from "lucide-react";

import { formatAgo } from "@/lib/panel/format";
import { RUN_STATUS_VARIANT } from "@/lib/panel/schedule-steps";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

/** A schedule's last run: status, when, and its log behind a toggle. */
export function LastRun({ schedule }: { schedule: ScheduleDto }) {
	const formatDateTime = useFormatDateTime();
	const run = schedule.lastRun;
	if (!run) {
		return <span className="text-muted-foreground text-xs">Never run</span>;
	}
	return (
		<Collapsible>
			<div className="flex flex-wrap items-center gap-2 text-xs">
				<Badge className="capitalize" variant={RUN_STATUS_VARIANT[run.status]}>
					{run.status === "running" ? (
						<Loader2 className="animate-spin" />
					) : null}
					{run.status}
				</Badge>
				<span
					className="text-muted-foreground"
					title={formatDateTime(run.startedAt)}
				>
					{run.trigger === "manual" ? "Run manually" : "Ran"}{" "}
					{formatAgo(run.startedAt)}
				</span>
				{run.reason === "creator_lost_permission" ? (
					<span className="text-muted-foreground">
						· skipped: creator lost permission
					</span>
				) : null}
				{run.log ? (
					<CollapsibleTrigger
						render={
							<Button
								className="group/log h-6 px-1.5"
								size="xs"
								variant="ghost"
							/>
						}
					>
						<ChevronRight className="transition-transform group-data-[panel-open]/log:rotate-90" />
						Log
					</CollapsibleTrigger>
				) : null}
			</div>
			{run.log ? (
				<CollapsibleContent>
					<pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-black p-3 font-mono text-[11px] text-neutral-200 leading-relaxed">
						{run.log}
					</pre>
				</CollapsibleContent>
			) : null}
		</Collapsible>
	);
}
