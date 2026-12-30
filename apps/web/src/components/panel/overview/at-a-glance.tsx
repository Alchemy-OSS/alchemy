"use client";

import { cn } from "@alchemy/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { Ago } from "@/components/ago-time";
import { api } from "@/lib/api";
import { formatBytes, formatDuration } from "@/lib/panel/format";
import {
	backupIsStale,
	latestBackup,
	nextSchedule,
	summarizeNames,
} from "@/lib/panel/overview-live";
import { panelKeys } from "@/lib/panel/queries";
import { useServerSocket } from "@/lib/panel/use-server-socket";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

import { usePanel } from "../panel-context";

function Row({
	label,
	value,
	detail,
	href,
	title,
	tone,
}: {
	label: string;
	value: ReactNode;
	detail?: ReactNode;
	href?: string;
	title?: string;
	tone?: "warn";
}) {
	const body = (
		<>
			<span className="text-[13px] text-muted-foreground">{label}</span>
			<span className="flex min-w-0 items-baseline justify-end gap-2 text-right">
				{detail ? (
					<span className="min-w-0 truncate text-[13px] text-muted-foreground">
						{detail}
					</span>
				) : null}
				<span
					className={cn(
						"shrink-0 text-sm tabular-nums",
						tone === "warn" ? "text-amber-600 dark:text-amber-400" : null
					)}
				>
					{value}
				</span>
				{href ? (
					<ArrowRight
						aria-hidden
						className="size-3.5 shrink-0 self-center text-muted-foreground/60 transition-transform group-hover/row:translate-x-0.5 group-hover/row:text-foreground"
					/>
				) : null}
			</span>
		</>
	);
	const className =
		"group/row flex min-h-10 items-center justify-between gap-4 py-2";
	return (
		<li title={title}>
			{href ? (
				<Link
					className={cn(
						className,
						"-mx-2 rounded-md px-2 hover:bg-foreground/[0.04]"
					)}
					href={href as Route}
				>
					{body}
				</Link>
			) : (
				<div className={className}>{body}</div>
			)}
		</li>
	);
}

function PlayersRow({ live }: { live: boolean }) {
	const { basePath, can, server } = usePanel();
	const { stats } = useServerSocket();
	const online = stats?.players?.online ?? 0;
	const players = useQuery({
		enabled: live && can("players") && online > 0,
		queryFn: () => api.players.list(server.id),
		queryKey: panelKeys.players(server.id),
	});
	if (!(live && stats?.players)) {
		return null;
	}
	const names =
		online > 0 && players.data
			? summarizeNames(players.data.players.map((player) => player.name))
			: "";
	return (
		<Row
			detail={names}
			href={can("players") ? `${basePath}/players` : undefined}
			label="Players"
			value={`${stats.players.online} / ${stats.players.max}`}
		/>
	);
}

function UptimeRow({ live }: { live: boolean }) {
	const { stats } = useServerSocket();
	if (!(live && stats)) {
		return null;
	}
	return (
		<Row label="Running for" value={formatDuration(stats.uptimeSeconds)} />
	);
}

function BackupRow() {
	const formatDateTime = useFormatDateTime();
	const { basePath, server } = usePanel();
	const backups = useQuery({
		queryFn: () => api.backups.list(server.id),
		queryKey: panelKeys.backups(server.id),
	});
	if (!backups.data) {
		return null;
	}
	const backup = latestBackup(backups.data.backups);
	if (!backup) {
		return (
			<Row href={`${basePath}/backups`} label="Last backup" value="None yet" />
		);
	}
	return (
		<Row
			detail={formatBytes(backup.sizeBytes)}
			href={`${basePath}/backups`}
			label="Last backup"
			title={formatDateTime(backup.createdAt)}
			tone={backupIsStale(backup.createdAt) ? "warn" : undefined}
			value={<Ago at={backup.createdAt} />}
		/>
	);
}

function ScheduleRow() {
	const formatDateTime = useFormatDateTime();
	const { basePath, server } = usePanel();
	const schedules = useQuery({
		queryFn: () => api.schedules.list(server.id),
		queryKey: panelKeys.schedules(server.id),
	});
	if (!schedules.data) {
		return null;
	}
	const upcoming = nextSchedule(schedules.data.schedules);
	if (!upcoming?.nextRunAt) {
		return (
			<Row
				href={`${basePath}/schedules`}
				label="Next task"
				value="Nothing scheduled"
			/>
		);
	}
	return (
		<Row
			detail={upcoming.name}
			href={`${basePath}/schedules`}
			label="Next task"
			title={formatDateTime(upcoming.nextRunAt)}
			value={<Ago at={upcoming.nextRunAt} />}
		/>
	);
}

/**
 * The facts an admin checks first, each one a link to the section that
 * owns it: who is on, how long it has been up, the last backup and the
 * next scheduled task.
 */
export function AtAGlance({ live }: { live: boolean }) {
	const { can } = usePanel();
	return (
		<section
			aria-labelledby="glance-heading"
			className="grid content-start gap-1"
		>
			<h2 className="font-medium text-sm" id="glance-heading">
				Right now
			</h2>
			<ul className="rounded-xl bg-card px-4 py-1">
				<PlayersRow live={live} />
				<UptimeRow live={live} />
				{can("backups") ? <BackupRow /> : null}
				{can("schedules") ? <ScheduleRow /> : null}
			</ul>
		</section>
	);
}
