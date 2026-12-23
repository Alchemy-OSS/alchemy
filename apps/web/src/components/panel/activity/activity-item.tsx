"use client";

import { Button } from "@alchemy/ui/components/button";
import { ArrowUpRight, Copy } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useCallback } from "react";

import { activityIcon, actorVia } from "@/components/activity/activity-meta";
import { canSeeTab } from "@/lib/panel/access";
import {
	ACTIVITY_CATEGORY_LABELS,
	activityCategory,
	activityTarget,
} from "@/lib/panel/activity-pro";
import { formatAgo } from "@/lib/panel/format";
import type { ActivityEntry } from "@/lib/panel/queries";
import { sectionHref } from "@/lib/panel/sections";
import { clockIn } from "@/lib/time-zone";
import { useFormatDateTime, useViewerTimeZone } from "@/lib/viewer-time-zone";

import { usePanel } from "../panel-context";

function clockTime(iso: string, timeZone: string): string {
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? "" : clockIn(date, timeZone);
}

/** One audit log entry, with a link to where it happened and a copy button. */
export function ActivityItem({
	entry,
	onCopy,
}: {
	entry: ActivityEntry;
	onCopy: (entry: ActivityEntry) => void;
}) {
	const timeZone = useViewerTimeZone();
	const formatDateTime = useFormatDateTime();
	const { access, basePath } = usePanel();
	const Icon = activityIcon(entry);
	const copy = useCallback(() => onCopy(entry), [entry, onCopy]);
	const target = activityTarget(entry.type);
	const link = target && canSeeTab(access, target.segment) ? target : null;
	return (
		<li className="group/entry -mx-2 flex items-start gap-3 rounded-md px-2 py-2.5 transition-colors hover:bg-card">
			<Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
			<div className="min-w-0 flex-1">
				<p className="break-words text-sm">{entry.message}</p>
				<p className="text-muted-foreground text-xs">
					<time
						dateTime={entry.createdAt}
						title={formatDateTime(entry.createdAt)}
					>
						<span className="tabular-nums">
							{clockTime(entry.createdAt, timeZone)}
						</span>
						{" · "}
						{formatAgo(entry.createdAt)}
					</time>
					{entry.actor ? (
						<>
							{" · "}
							<span title={entry.actor.email ?? undefined}>
								{entry.actor.name}
							</span>
						</>
					) : null}
					{actorVia(entry) ? <> · {actorVia(entry)}</> : null}
					{" · "}
					<span title={ACTIVITY_CATEGORY_LABELS[activityCategory(entry.type)]}>
						{entry.type}
					</span>
					{entry.ip ? (
						<>
							{" · "}
							<span title={entry.userAgent ?? undefined}>{entry.ip}</span>
						</>
					) : null}
				</p>
			</div>
			<div className="flex shrink-0 items-center gap-0.5">
				{link ? (
					<Button
						aria-label={`${link.label} (${entry.message})`}
						nativeButton={false}
						render={
							<Link href={sectionHref(basePath, link.segment) as Route} />
						}
						size="xs"
						title={link.label}
						variant="ghost"
					>
						<span className="hidden md:inline">{link.label}</span>
						<ArrowUpRight />
					</Button>
				) : null}
				<Button
					aria-label={`Copy details (${entry.message})`}
					onClick={copy}
					size="icon-xs"
					title="Copy details"
					variant="ghost"
				>
					<Copy />
				</Button>
			</div>
		</li>
	);
}
