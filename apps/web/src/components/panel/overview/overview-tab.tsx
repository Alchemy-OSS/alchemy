"use client";

import {
	Card,
	CardAction,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Progress } from "@alchemy/ui/components/progress";
import { ExternalLink } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";

import { hasMetricsHistory } from "@/lib/panel/metrics";
import { XpromoCard } from "@/components/xpromo";
import { dirname, filesHref } from "@/lib/panel/paths";
import { useServerSocket } from "@/lib/panel/use-server-socket";
import { showsTf2Promo } from "@/lib/xpromo";

import { CrashBanner } from "../crash-banner";
import { usePanel } from "../panel-context";
import { stateScreenFor } from "../state-screens";
import { AtAGlance } from "./at-a-glance";
import { ConnectCard } from "./connect-card";
import { GettingStartedCard } from "./getting-started-card";
import { JobsTimeline } from "./jobs-timeline";
import { LiveConsole } from "./live-console";
import { MetricsSection } from "./metrics-section";

function QuickConfigCard() {
	const { game, basePath } = usePanel();
	return (
		<Card variant="plain">
			<CardHeader>
				<CardTitle>Files</CardTitle>
				<CardDescription>
					Every file on the server is yours to open and edit.
					{game.configFiles.length > 0 ? " The main settings files:" : null}
				</CardDescription>
				<CardAction>
					<Link
						className="text-[13px] text-muted-foreground hover:text-foreground"
						href={`${basePath}/files` as Route}
					>
						All files
					</Link>
				</CardAction>
			</CardHeader>
			<CardContent>
				<ul className="-mx-2">
					{game.configFiles.map((file) => (
						<li key={file.path}>
							<Link
								className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-foreground/[0.04]"
								href={
									filesHref(`${basePath}/files`, {
										edit: file.path,
										path: dirname(file.path),
									}) as Route
								}
							>
								<span>{file.label}</span>
								<span className="truncate text-muted-foreground text-xs">
									{file.path}
								</span>
							</Link>
						</li>
					))}
				</ul>
				{game.docsUrl ? (
					<a
						className="mt-3 inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
						href={game.docsUrl}
						rel="noopener noreferrer"
						target="_blank"
					>
						Game server docs <ExternalLink className="size-3" />
					</a>
				) : null}
			</CardContent>
		</Card>
	);
}

function InstallProgressCard() {
	const { install } = useServerSocket();
	if (!install) {
		return null;
	}
	const percent = Math.round(install.progress * 100);
	return (
		<Card variant="plain">
			<CardHeader>
				<CardTitle>Installing game files</CardTitle>
				<CardDescription>{install.message}</CardDescription>
				<CardAction className="text-sm tabular-nums">{percent}%</CardAction>
			</CardHeader>
			<CardContent>
				<Progress value={percent} />
			</CardContent>
		</Card>
	);
}

export function OverviewTab() {
	const { game, server, can, isOwner } = usePanel();
	const screen = stateScreenFor(server);
	const live = server.status === "active" && server.agentConnected;
	const showMetrics = can("console.read") && hasMetricsHistory(server.status);
	return (
		<div className="space-y-8">
			<CrashBanner />
			{screen}
			<InstallProgressCard />
			{isOwner ? <GettingStartedCard /> : null}
			{live && can("console.read") ? (
				<div className="grid gap-x-10 gap-y-8 lg:grid-cols-3">
					<div className="min-w-0 lg:col-span-2">
						<LiveConsole />
					</div>
					<AtAGlance live />
				</div>
			) : (
				<AtAGlance live={false} />
			)}
			<ConnectCard />
			{showMetrics ? <MetricsSection live={live} /> : null}
			<div className="grid gap-10 lg:grid-cols-3">
				<div className="lg:col-span-2">
					<JobsTimeline />
				</div>
				<div className="space-y-8">
					<QuickConfigCard />
					{showsTf2Promo(game.id) ? (
						<XpromoCard surface="alchemy-tf2-panel" />
					) : null}
				</div>
			</div>
		</div>
	);
}
