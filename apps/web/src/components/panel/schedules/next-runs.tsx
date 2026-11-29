"use client";

import { useEffect, useMemo, useState } from "react";

import { browserTimeZone } from "@/lib/panel/cron";
import {
	formatRunTime,
	nextCronRuns,
	untilInWords,
} from "@/lib/panel/schedules-pro";

/** The current time, refreshed every half minute so "in 5 minutes" stays true. */
export function useNow(everyMs = 30_000): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), everyMs);
		return () => window.clearInterval(timer);
	}, [everyMs]);
	return now;
}

/**
 * The coming runs of a cron expression, on the schedule's own clock and,
 * when the viewer lives in another time zone, on theirs too. Renders
 * nothing for an expression the preview cannot read.
 */
export function NextRuns({
	count = 5,
	cron,
	now,
	timezone,
}: {
	count?: number;
	cron: string;
	now: number;
	timezone: string;
}) {
	const viewerZone = useMemo(browserTimeZone, []);
	// Recomputing on every tick would be wasted work: the list only changes
	// when a run passes, so key it on the minute.
	const minute = Math.floor(now / 60_000);
	const runs = useMemo(
		() => nextCronRuns(cron, timezone, minute * 60_000, count),
		[count, cron, minute, timezone]
	);
	if (!runs) {
		return null;
	}
	if (runs.length === 0) {
		return (
			<p className="text-muted-foreground text-xs">
				This expression never runs.
			</p>
		);
	}
	const otherZone = viewerZone !== timezone;
	return (
		<ol className="grid gap-0.5 text-xs tabular-nums">
			{runs.map((run) => {
				const instant = run.getTime();
				const own = formatRunTime(instant, timezone, now);
				const mine = formatRunTime(instant, viewerZone, now);
				return (
					<li className="flex flex-wrap gap-x-2" key={instant}>
						<span>{own}</span>
						<span className="text-muted-foreground">
							{untilInWords(instant, now)}
							{otherZone && mine !== own ? ` · ${mine} your time` : ""}
						</span>
					</li>
				);
			})}
		</ol>
	);
}
