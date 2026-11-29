"use client";

import { describeTrigger } from "@alchemy/shared/schedule-triggers";
import type { ScheduleDto } from "@alchemy/shared/schedules";

import { describeCron, formatInZone } from "@/lib/panel/cron";

/**
 * When a schedule runs, for the schedule list (batch 2 triggers): the cron
 * summary as before, or one line for a trigger ("When the server starts",
 * "After 'Nightly backup' succeeds", "Once on 3 Dec at 18:00"), then the
 * next run for clock schedules and how many events were skipped.
 */
export function ScheduleWhen({
	creator,
	nameOf,
	schedule,
}: {
	creator: string | null;
	/** Name of another schedule of this server (for "After 'X' succeeds"). */
	nameOf: (id: string) => string | null;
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
				<p className="text-muted-foreground text-xs">
					Next run:{" "}
					<span className="text-foreground">
						{schedule.enabled
							? formatInZone(schedule.nextRunAt, schedule.timezone)
							: "paused"}
					</span>
				</p>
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
			{summary ?? <code className="font-mono">{cron}</code>}
			{summary ? (
				<code className="ml-1.5 font-mono text-[11px] opacity-70">{cron}</code>
			) : null}{" "}
			· {zone}
			{creator ? ` · ${creator}` : null}
		</p>
	);
}
