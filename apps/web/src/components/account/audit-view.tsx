"use client";

import type {
	AccountAuditEntryDto,
	AccountAuditResponse,
} from "@alchemy/shared/account-security";
import { Button, buttonVariants } from "@alchemy/ui/components/button";
import {
	Card,
	CardAction,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@alchemy/ui/components/empty";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@alchemy/ui/components/table";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Download, Loader2 } from "lucide-react";
import { useCallback, useId, useMemo, useState } from "react";

import { activityIcon } from "@/components/activity/activity-meta";
import { Ago } from "@/components/ago-time";
import { SkeletonOf } from "@/components/skullet";
import { accountLoad } from "@/lib/account-load";
import {
	AUDIT_CSV_LIMIT_TEXT,
	AUDIT_PAGE_SIZE,
	auditActorLabel,
	auditDeviceLabel,
	auditScopeLabel,
} from "@/lib/account-security";
import { api } from "@/lib/api";
import { ApiRequestError } from "@/lib/api-request";
import { queryKeys } from "@/lib/query-keys";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

import { LoadFailure } from "./load-failure";
import { SAMPLE_AUDIT } from "./skeleton-samples";

const ALL_SERVERS = "all";

function AuditRow({ entry }: { entry: AccountAuditEntryDto }) {
	const formatDateTime = useFormatDateTime();
	const Icon = activityIcon(entry);
	const device = auditDeviceLabel(entry);
	return (
		<TableRow>
			<TableCell className="whitespace-nowrap align-top">
				{/* The exact time is visible text, not a hover-only title, so
				    keyboard, touch and screen-reader users can read it too. */}
				<time className="flex flex-col" dateTime={entry.createdAt}>
					<span>
						<Ago at={entry.createdAt} />
					</span>
					<span className="text-muted-foreground text-xs">
						{formatDateTime(entry.createdAt)}
					</span>
				</time>
			</TableCell>
			<TableCell className="min-w-56 whitespace-normal align-top">
				<div className="flex gap-2">
					<Icon
						aria-hidden
						className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
					/>
					<div className="min-w-0">
						<p className="break-words">{entry.message}</p>
						<p className="text-muted-foreground text-xs">{entry.type}</p>
					</div>
				</div>
			</TableCell>
			<TableCell className="align-top">{auditScopeLabel(entry)}</TableCell>
			<TableCell className="align-top">
				<span title={entry.actor?.email ?? undefined}>
					{auditActorLabel(entry)}
				</span>
			</TableCell>
			{/* Device and IP share one column, the IP under the device as the
			    exact time sits under "when", so the table fits the page. A full
			    IPv6 address may break at any point rather than widen it. */}
			<TableCell className="whitespace-normal align-top">
				{device || entry.ip ? (
					<span className="flex flex-col">
						{device ? (
							<span title={entry.userAgent ?? undefined}>
								{device}
								{entry.userAgent ? (
									<span className="sr-only">, {entry.userAgent}</span>
								) : null}
							</span>
						) : null}
						{entry.ip ? (
							<span className="wrap-anywhere text-muted-foreground text-xs tabular-nums">
								{entry.ip}
							</span>
						) : null}
					</span>
				) : (
					<span className="text-muted-foreground">—</span>
				)}
			</TableCell>
		</TableRow>
	);
}

/** The loaded entries: the table with its "Load older" button, or the empty state. */
function AuditEntries({
	entries,
	hasMore,
	loadingMore,
	onMore,
}: {
	entries: AccountAuditEntryDto[];
	hasMore: boolean;
	loadingMore: boolean;
	onMore: () => void;
}) {
	if (entries.length === 0) {
		return (
			<Empty>
				<EmptyHeader>
					<EmptyTitle>No activity yet</EmptyTitle>
					<EmptyDescription>
						Sign-ins, security changes and actions on your servers show up here.
					</EmptyDescription>
				</EmptyHeader>
			</Empty>
		);
	}
	return (
		<div className="grid gap-4">
			<Table>
				<TableHeader>
					<TableRow>
						<TableHead>When</TableHead>
						<TableHead>Event</TableHead>
						<TableHead>Where</TableHead>
						<TableHead>Who</TableHead>
						<TableHead>Device and IP</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{entries.map((entry) => (
						<AuditRow entry={entry} key={entry.id} />
					))}
				</TableBody>
			</Table>
			{hasMore ? (
				<div className="flex justify-center">
					<Button disabled={loadingMore} onClick={onMore} variant="outline">
						{loadingMore ? <Loader2 className="animate-spin" /> : null}
						Load older entries
					</Button>
				</div>
			) : null}
		</div>
	);
}

/**
 * Account → Audit log (v6 L8): the caller's own actions, everything on
 * servers they own and account security events, newest first, with a
 * server filter, paging and a CSV download.
 */
export function AuditView() {
	const filterId = useId();
	const [serverId, setServerId] = useState<string | null>(null);
	const servers = useQuery({
		queryFn: api.listServers,
		queryKey: queryKeys.servers,
		select: (data) => data.servers,
	});
	const query = useInfiniteQuery({
		getNextPageParam: (page: AccountAuditResponse) =>
			page.nextCursor ?? undefined,
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) =>
			api.account.audit({
				before: pageParam,
				limit: AUDIT_PAGE_SIZE,
				serverId: serverId ?? undefined,
			}),
		queryKey: queryKeys.accountAudit(serverId),
		retry: (count, error) =>
			!(error instanceof ApiRequestError && error.status === 404) && count < 2,
	});
	const entries = useMemo(
		() => query.data?.pages.flatMap((page) => page.entries) ?? [],
		[query.data]
	);
	const onServer = useCallback((value: string | null) => {
		setServerId(!value || value === ALL_SERVERS ? null : value);
	}, []);
	const onMore = useCallback(() => query.fetchNextPage(), [query]);
	const pageFailed = query.isFetchNextPageError;
	const onRetry = useCallback(
		() => (pageFailed ? query.fetchNextPage() : query.refetch()),
		[pageFailed, query]
	);

	const serverLabel = serverId
		? (servers.data?.find((server) => server.id === serverId)?.name ?? "Server")
		: "All activity";
	const csvUrl = api.account.auditCsvUrl({ serverId: serverId ?? undefined });
	const load = accountLoad(query);
	const unavailable = load === "unsupported";
	const failure = query.error ? (
		<LoadFailure
			busy={query.isFetching}
			error={query.error}
			onRetry={onRetry}
			title={
				pageFailed
					? "Couldn't load older entries"
					: "Couldn't load the audit log"
			}
		/>
	) : null;

	let body: React.ReactNode;
	if (unavailable) {
		body = (
			<p className="text-muted-foreground text-sm">
				The audit log needs a newer control plane. Ask your operator to update
				the API.
			</p>
		);
	} else if (load === "error") {
		body = failure;
	} else {
		body = (
			<SkeletonOf
				data={query.data ? entries : undefined}
				id="account-audit"
				label="Loading the audit log"
				sample={SAMPLE_AUDIT}
			>
				{(rows) => (
					<div className="grid grid-cols-1 gap-4">
						{/* A failed page or refresh keeps the entries that are here;
						    Try again then stands in for "Load older entries". */}
						<AuditEntries
							entries={rows}
							hasMore={query.hasNextPage && !pageFailed}
							loadingMore={query.isFetchingNextPage}
							onMore={onMore}
						/>
						{failure}
					</div>
				)}
			</SkeletonOf>
		);
	}

	return (
		// The six-column table needs more than the narrow account column: from
		// xl up the card spreads 104px past it on each side (52rem in all).
		<Card className="xl:mx-[calc((100%-52rem)/2)]" variant="plain">
			{/* Below sm the filter and CSV link wrap under the description
			    instead of squeezing it into a narrow first column. */}
			<CardHeader className="max-sm:grid-cols-1!">
				<CardTitle>Audit log</CardTitle>
				<CardDescription>
					Your actions, everything that happened on servers you own and security
					events on your account. IP addresses are kept for 90 days.
					{unavailable ? null : ` ${AUDIT_CSV_LIMIT_TEXT}`}
				</CardDescription>
				<CardAction className="flex flex-wrap items-center gap-2 max-sm:col-start-1 max-sm:row-span-1 max-sm:row-start-3 max-sm:mt-2 max-sm:justify-self-start">
					<label className="sr-only" htmlFor={filterId}>
						Filter by server
					</label>
					<Select onValueChange={onServer} value={serverId ?? ALL_SERVERS}>
						<SelectTrigger className="w-44" id={filterId} size="sm">
							<SelectValue>{serverLabel}</SelectValue>
						</SelectTrigger>
						<SelectContent>
							<SelectItem value={ALL_SERVERS}>All activity</SelectItem>
							{(servers.data ?? []).map((server) => (
								<SelectItem key={server.id} value={server.id}>
									{server.name}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
					{unavailable ? null : (
						<a
							className={buttonVariants({ size: "sm", variant: "outline" })}
							download
							href={csvUrl}
						>
							<Download /> Download CSV
						</a>
					)}
				</CardAction>
			</CardHeader>
			<CardContent>{body}</CardContent>
		</Card>
	);
}
