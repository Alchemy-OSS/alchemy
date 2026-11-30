"use client";

import {
	type CrashIncidentDto,
	type CrashSignatureMatchDto,
	JAVA_VERSION_SIGNATURE_ID,
	javaSwitchAdvice,
} from "@alchemy/shared/crashes";
import type { JavaRuntime } from "@alchemy/shared/java-runtime";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardAction,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@alchemy/ui/components/collapsible";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { Bot, ChevronRight, RefreshCw } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useCallback } from "react";

import { ApiRequestError, api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import {
	assistantAvailable,
	CRASHES_ANCHOR,
	crashActionTarget,
	crashOccurrencesLabel,
	explainCrashHref,
} from "@/lib/panel/crashes";
import { formatAgo, formatDateTime } from "@/lib/panel/format";
import { incidentJavaSwitch, javaSwitchHref } from "@/lib/panel/java-runtime";
import { panelKeys } from "@/lib/panel/queries";
import { useFeatures } from "@/lib/use-billing";

import { usePanel } from "../panel-context";

/** Older APIs have no crashes route: the card is hidden instead of erroring. */
function isMissingRoute(error: unknown): boolean {
	return (
		error instanceof ApiRequestError &&
		(error.status === 404 || error.status === 501) &&
		error.code !== "server_not_found"
	);
}

function SignatureRow({
	match,
	javaSwitch = null,
}: {
	match: CrashSignatureMatchDto;
	/** pt-java: the Java a "Wrong Java version" crash asks for. */
	javaSwitch?: JavaRuntime | null;
}) {
	const { basePath, game, can } = usePanel();
	const target = match.action
		? crashActionTarget(match.action, basePath, game.id)
		: null;
	const java =
		match.id === JAVA_VERSION_SIGNATURE_ID && can("settings")
			? javaSwitch
			: null;
	return (
		<li className="grid gap-1 rounded-md bg-background px-3 py-2">
			<p className="font-medium text-sm">{match.title}</p>
			<p className="text-muted-foreground text-xs">
				{java && !match.javaRuntime ? javaSwitchAdvice(java) : match.advice}
			</p>
			{(target && can(target.permission)) || java ? (
				<div className="flex flex-wrap gap-2">
					{java ? (
						<Button
							nativeButton={false}
							render={<Link href={javaSwitchHref(basePath, java) as Route} />}
							size="xs"
							variant="outline"
						>
							Switch to {java.label}
						</Button>
					) : null}
					{target && can(target.permission) ? (
						<Button
							nativeButton={false}
							render={<Link href={target.href as Route} />}
							size="xs"
							variant="outline"
						>
							{target.label}
						</Button>
					) : null}
				</div>
			) : null}
		</li>
	);
}

function MonoBlock({
	label,
	children,
}: {
	label: string;
	children: React.ReactNode;
}) {
	return (
		<Collapsible>
			<CollapsibleTrigger
				render={
					<Button
						className="group/block h-6 px-1.5"
						size="xs"
						variant="ghost"
					/>
				}
			>
				<ChevronRight className="transition-transform group-data-[panel-open]/block:rotate-90" />
				{label}
			</CollapsibleTrigger>
			<CollapsibleContent>
				<pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md bg-black p-3 font-mono text-[11px] text-neutral-200 leading-relaxed">
					{children}
				</pre>
			</CollapsibleContent>
		</Collapsible>
	);
}

function IncidentItem({
	incident,
	explain,
}: {
	incident: CrashIncidentDto;
	explain: boolean;
}) {
	const { basePath, game, server } = usePanel();
	const title =
		incident.signatures.map((match) => match.title).join(", ") ||
		"Unknown cause";
	const javaSwitch = incidentJavaSwitch(game, server.variables, incident);
	const reportPath = incident.crashReport?.path ?? incident.crashReportPath;
	return (
		<li className="grid gap-3 rounded-lg bg-card p-4">
			<div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
				<div className="min-w-0 space-y-1">
					<p className="flex flex-wrap items-center gap-2 font-medium text-sm">
						{title}
						<Badge
							variant={
								incident.state === "crash_loop" ? "destructive" : "outline"
							}
						>
							{crashOccurrencesLabel(incident.state, incident.occurrences)}
						</Badge>
					</p>
					<p className="text-muted-foreground text-xs">
						<time dateTime={incident.at} title={formatDateTime(incident.at)}>
							{formatAgo(incident.at)}
						</time>
						{incident.occurrences > 1 ? (
							<>
								{" · last "}
								<time
									dateTime={incident.lastAt}
									title={formatDateTime(incident.lastAt)}
								>
									{formatAgo(incident.lastAt)}
								</time>
							</>
						) : null}
					</p>
				</div>
				{explain ? (
					<Button
						className="shrink-0"
						nativeButton={false}
						render={
							<Link href={explainCrashHref(basePath, incident.id) as Route} />
						}
						size="sm"
						variant="outline"
					>
						<Bot /> Explain with assistant
					</Button>
				) : null}
			</div>
			{incident.signatures.length > 0 ? (
				<ul className="grid gap-2">
					{incident.signatures.map((match) => (
						<SignatureRow
							javaSwitch={javaSwitch}
							key={match.id}
							match={match}
						/>
					))}
				</ul>
			) : (
				<p className="text-muted-foreground text-xs">
					No known crash pattern matched. Check the console output below or ask
					the assistant.
				</p>
			)}
			<div className="grid gap-1">
				{incident.consoleTail.length > 0 ? (
					<MonoBlock
						label={`Console output (${incident.consoleTail.length} lines)`}
					>
						{incident.consoleTail.join("\n")}
					</MonoBlock>
				) : null}
				{incident.crashReport ? (
					<MonoBlock label={`Crash report: ${incident.crashReport.path}`}>
						{incident.crashReport.excerpt}
						{incident.crashReport.truncated
							? "\n… (truncated, download the file for the rest)"
							: ""}
					</MonoBlock>
				) : null}
				{!incident.crashReport && reportPath ? (
					<p className="text-muted-foreground text-xs">
						Crash report: <span className="font-medium">{reportPath}</span>
					</p>
				) : null}
			</div>
		</li>
	);
}

/** v7 P1: crash incidents with matched causes, on the Activity tab. */
export function CrashesCard() {
	const { server, can } = usePanel();
	const features = useFeatures();
	const allowed = can("console.read");
	const query = useQuery({
		enabled: allowed,
		queryFn: () => api.crashes(server.id),
		queryKey: panelKeys.crashes(server.id),
		retry: (count, error) => !isMissingRoute(error) && count < 2,
	});
	const onRefresh = useCallback(() => query.refetch(), [query]);
	if (!allowed || isMissingRoute(query.error)) {
		return null;
	}
	const incidents = query.data?.incidents ?? [];
	let body: React.ReactNode;
	if (query.isPending) {
		body = <Skeleton className="h-16" />;
	} else if (query.isError) {
		body = (
			<p className="text-muted-foreground text-sm">
				Couldn't load crashes: {errorMessage(query.error)}
			</p>
		);
	} else if (incidents.length === 0) {
		body = (
			<p className="text-muted-foreground text-sm">
				No crashes in the last 30 days.
			</p>
		);
	} else {
		body = (
			<ul className="grid gap-2">
				{incidents.map((incident) => (
					<IncidentItem
						explain={assistantAvailable(features)}
						incident={incident}
						key={incident.id}
					/>
				))}
			</ul>
		);
	}
	return (
		<Card className="scroll-mt-4" id={CRASHES_ANCHOR} variant="plain">
			<CardHeader>
				<CardTitle>Crashes</CardTitle>
				<CardDescription>
					Why the game stopped unexpectedly, with likely causes and fixes.
				</CardDescription>
				<CardAction>
					<Button
						aria-label="Refresh crashes"
						disabled={query.isFetching}
						onClick={onRefresh}
						size="icon-sm"
						variant="ghost"
					>
						<RefreshCw
							className={query.isFetching ? "animate-spin" : undefined}
						/>
					</Button>
				</CardAction>
			</CardHeader>
			<CardContent>{body}</CardContent>
		</Card>
	);
}
