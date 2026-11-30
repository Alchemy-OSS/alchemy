"use client";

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
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@alchemy/ui/components/empty";
import { Input } from "@alchemy/ui/components/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
	ArrowUpRight,
	Copy,
	Download,
	RefreshCw,
	Search,
	X,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { activityIcon, actorVia } from "@/components/activity/activity-meta";
import { Keys } from "@/components/keys";
import { type PaletteCommand, paletteStore } from "@/lib/command-palette";
import { errorMessage } from "@/lib/errors";
import { canSeeTab } from "@/lib/panel/access";
import {
	ACTIVITY_CATEGORY_LABELS,
	type ActivityCategoryId,
	type ActivityFilter,
	activityCategory,
	activityCsv,
	activityDetails,
	activityFacets,
	activityTarget,
	filterActivity,
	groupByDay,
	isFiltering,
	NO_ACTIVITY_FILTER,
} from "@/lib/panel/activity-pro";
import { formatAgo, formatDateTime } from "@/lib/panel/format";
import {
	type ActivityEntry,
	fetchActivity,
	panelKeys,
} from "@/lib/panel/queries";
import { sectionHref } from "@/lib/panel/sections";
import { useServerSocket } from "@/lib/panel/use-server-socket";
import { shortcutStore } from "@/lib/shortcuts";

import { usePageKeys } from "../backups/use-page-keys";
import { usePanel } from "../panel-context";
import { CrashesCard } from "./crashes-card";

const ALL = "all";
/** Entries loaded at first, and the most the API hands out in one call. */
const FIRST_PAGE = 200;
const MAX_ENTRIES = 500;

const SHORTCUTS = {
	heading: "Activity",
	id: "activity",
	items: [
		{ keys: ["F"], label: "Search activity" },
		{ keys: ["R"], label: "Refresh" },
		{ keys: ["Esc"], label: "Clear the search" },
	],
	order: 100,
} as const;

const CLOCK = new Intl.DateTimeFormat("en-GB", {
	hour: "2-digit",
	hourCycle: "h23",
	minute: "2-digit",
});

function clockTime(iso: string): string {
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? "" : CLOCK.format(date);
}

function ActivityItem({
	entry,
	onCopy,
}: {
	entry: ActivityEntry;
	onCopy: (entry: ActivityEntry) => void;
}) {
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
						<span className="tabular-nums">{clockTime(entry.createdAt)}</span>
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

const ACTIVITY_POLL_MS = 30_000;

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one tab wiring filters, paging and refresh; the pieces live in lib/panel/activity-pro.ts
export function ActivityTab() {
	const { server } = usePanel();
	const [filter, setFilter] = useState<ActivityFilter>(NO_ACTIVITY_FILTER);
	const [limit, setLimit] = useState(FIRST_PAGE);
	const searchRef = useRef<HTMLInputElement>(null);
	const { connected } = useServerSocket();
	const baseKey = panelKeys.activity(server.id);
	const query = useQuery({
		placeholderData: keepPreviousData,
		queryFn: () => fetchActivity(server.id, limit),
		// The first page shares its cache entry with the rest of the panel.
		queryKey: limit === FIRST_PAGE ? baseKey : [...baseKey, limit],
		// Socket frames (status, backups, schedules, disk) invalidate this list,
		// so it only polls while the socket is down (v4 U10).
		refetchInterval: connected ? false : ACTIVITY_POLL_MS,
		refetchIntervalInBackground: false,
	});
	const onSearch = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
		const { value } = event.target;
		setFilter((current) => ({ ...current, query: value }));
	}, []);
	const onSearchKey = useCallback(
		(event: React.KeyboardEvent<HTMLInputElement>) => {
			if (event.key === "Escape") {
				if (event.currentTarget.value) {
					setFilter((current) => ({ ...current, query: "" }));
				} else {
					event.currentTarget.blur();
				}
			}
		},
		[]
	);
	const clearSearch = useCallback(
		() => setFilter((current) => ({ ...current, query: "" })),
		[]
	);
	const onCategory = useCallback(
		(value: string | null) =>
			setFilter((current) => ({
				...current,
				category: value && value !== ALL ? (value as ActivityCategoryId) : null,
			})),
		[]
	);
	const onPerson = useCallback(
		(value: string | null) =>
			setFilter((current) => ({
				...current,
				person: value && value !== ALL ? value : null,
			})),
		[]
	);
	const clearFilters = useCallback(() => setFilter(NO_ACTIVITY_FILTER), []);
	const { refetch } = query;
	const onRefresh = useCallback(() => {
		refetch();
		return true;
	}, [refetch]);
	const showMore = useCallback(() => setLimit(MAX_ENTRIES), []);
	const focusSearch = useCallback(() => {
		const input = searchRef.current;
		if (!input) {
			return false;
		}
		input.focus();
		input.select();
		return true;
	}, []);
	const onCopy = useCallback((entry: ActivityEntry) => {
		navigator.clipboard.writeText(activityDetails(entry)).then(
			() => toast.success("Copied the details"),
			() => toast.error("Could not copy")
		);
	}, []);

	const all = useMemo(() => query.data ?? [], [query.data]);
	const facets = useMemo(() => activityFacets(all), [all]);
	const shown = useMemo(() => filterActivity(all, filter), [all, filter]);
	const groups = useMemo(() => groupByDay(shown), [shown]);
	const filtering = isFiltering(filter);

	const exportCsv = useCallback(() => {
		if (shown.length === 0) {
			return;
		}
		const url = URL.createObjectURL(
			new Blob([activityCsv(shown)], { type: "text/csv;charset=utf-8" })
		);
		const anchor = document.createElement("a");
		anchor.href = url;
		anchor.download = `${server.name}-activity.csv`;
		anchor.click();
		URL.revokeObjectURL(url);
		toast.success(
			`Exported ${shown.length} ${shown.length === 1 ? "entry" : "entries"}`
		);
	}, [server.name, shown]);

	usePageKeys({ f: focusSearch, r: onRefresh });
	useEffect(() => shortcutStore.register(SHORTCUTS), []);
	const hasEntries = shown.length > 0;
	const commands = useMemo<PaletteCommand[]>(() => {
		const list: PaletteCommand[] = [
			{
				icon: <Search />,
				id: "activity-search",
				keywords: "find filter audit log",
				label: "Search activity",
				run: () => {
					// The palette gives focus back as it closes; go after that.
					window.setTimeout(focusSearch, 80);
				},
				shortcut: ["F"],
			},
			{
				icon: <RefreshCw />,
				id: "activity-refresh",
				keywords: "reload audit log",
				label: "Refresh activity",
				run: () => {
					onRefresh();
				},
				shortcut: ["R"],
			},
			{
				disabled: !hasEntries,
				icon: <Download />,
				id: "activity-export",
				keywords: "download csv audit log spreadsheet",
				label: "Export activity as CSV",
				run: exportCsv,
			},
		];
		if (filtering) {
			list.push({
				icon: <X />,
				id: "activity-clear",
				keywords: "reset",
				label: "Clear activity filters",
				run: clearFilters,
			});
		}
		return list;
	}, [clearFilters, exportCsv, filtering, focusSearch, hasEntries, onRefresh]);
	useEffect(
		() =>
			paletteStore.register({
				commands,
				heading: "Activity",
				id: "activity",
				order: 20,
			}),
		[commands]
	);

	const categoryLabel = useCallback(
		(value: string | null) =>
			value && value !== ALL
				? (ACTIVITY_CATEGORY_LABELS[value as ActivityCategoryId] ?? value)
				: "All types",
		[]
	);
	const personLabel = useCallback(
		(value: string | null) =>
			value && value !== ALL
				? (facets.people.find((person) => person.id === value)?.label ?? value)
				: "Everyone",
		[facets.people]
	);

	let body: React.ReactNode;
	if (query.isPending) {
		body = (
			<div className="space-y-3">
				{["a", "b", "c", "d"].map((k) => (
					<Skeleton className="h-10" key={k} />
				))}
			</div>
		);
	} else if (query.isError) {
		body = (
			<p className="text-muted-foreground text-sm">
				Couldn't load activity: {errorMessage(query.error)}
			</p>
		);
	} else if (query.data === null) {
		body = (
			<Empty>
				<EmptyHeader>
					<EmptyTitle>Activity log unavailable</EmptyTitle>
					<EmptyDescription>
						This API server doesn't expose an activity feed yet.
					</EmptyDescription>
				</EmptyHeader>
			</Empty>
		);
	} else if (groups.length === 0) {
		body = (
			<Empty>
				<EmptyHeader>
					<EmptyTitle>
						{filtering ? "No matching events" : "No activity yet"}
					</EmptyTitle>
					<EmptyDescription>
						{filtering
							? "Nothing matches the search and filters."
							: "Power, file, backup and billing events show up here."}
					</EmptyDescription>
				</EmptyHeader>
				{filtering ? (
					<Button onClick={clearFilters} size="sm" variant="outline">
						Clear filters
					</Button>
				) : null}
			</Empty>
		);
	} else {
		body = (
			<div className="space-y-4">
				{groups.map((group) => (
					<section key={group.label}>
						<h3 className="sticky top-0 z-10 flex items-baseline gap-2 bg-background py-1 font-medium text-muted-foreground text-xs">
							{group.label}
							<span className="font-normal tabular-nums">
								{group.entries.length}
							</span>
						</h3>
						<ul>
							{group.entries.map((entry) => (
								<ActivityItem entry={entry} key={entry.id} onCopy={onCopy} />
							))}
						</ul>
					</section>
				))}
				{all.length >= limit && limit < MAX_ENTRIES ? (
					<div className="flex justify-center">
						<Button
							disabled={query.isFetching}
							onClick={showMore}
							size="sm"
							variant="outline"
						>
							Show older entries
						</Button>
					</div>
				) : null}
			</div>
		);
	}

	return (
		<div className="space-y-12">
			<CrashesCard />
			<Card variant="plain">
				<CardHeader>
					<CardTitle>Activity</CardTitle>
					<CardDescription>
						Audit log of everything that happened to this server.
					</CardDescription>
					<CardAction className="flex items-center gap-1">
						<Button
							aria-label="Export as CSV"
							disabled={!hasEntries}
							onClick={exportCsv}
							size="icon-sm"
							title={
								filtering ? "Export the entries shown as CSV" : "Export as CSV"
							}
							variant="ghost"
						>
							<Download />
						</Button>
						<Button
							aria-label="Refresh"
							disabled={query.isFetching}
							onClick={onRefresh}
							size="icon-sm"
							title="Refresh (R)"
							variant="ghost"
						>
							<RefreshCw
								className={query.isFetching ? "animate-spin" : undefined}
							/>
						</Button>
					</CardAction>
				</CardHeader>
				<CardContent className="grid gap-4">
					{all.length > 0 ? (
						<div className="flex flex-wrap items-center gap-2">
							<div className="relative w-full sm:w-64">
								<Search
									aria-hidden
									className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
								/>
								<Input
									aria-label="Search activity"
									className="h-8 pr-8 pl-8"
									onChange={onSearch}
									onKeyDown={onSearchKey}
									placeholder="Search activity"
									ref={searchRef}
									value={filter.query}
								/>
								{filter.query ? (
									<button
										aria-label="Clear search"
										className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
										onClick={clearSearch}
										type="button"
									>
										<X className="size-3.5" />
									</button>
								) : (
									<Keys
										className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 sm:inline-flex"
										keys={["F"]}
									/>
								)}
							</div>
							<Select onValueChange={onCategory} value={filter.category ?? ALL}>
								<SelectTrigger aria-label="Filter by type" size="sm">
									<SelectValue>{categoryLabel}</SelectValue>
								</SelectTrigger>
								<SelectContent>
									<SelectItem value={ALL}>All types</SelectItem>
									{facets.categories.map((category) => (
										<SelectItem key={category.id} value={category.id}>
											{category.label}
											<span className="text-muted-foreground tabular-nums">
												{category.count}
											</span>
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<Select onValueChange={onPerson} value={filter.person ?? ALL}>
								<SelectTrigger aria-label="Filter by person" size="sm">
									<SelectValue>{personLabel}</SelectValue>
								</SelectTrigger>
								<SelectContent>
									<SelectItem value={ALL}>Everyone</SelectItem>
									{facets.people.map((person) => (
										<SelectItem key={person.id} value={person.id}>
											{person.label}
											<span className="text-muted-foreground tabular-nums">
												{person.count}
											</span>
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							{filtering ? (
								<Button onClick={clearFilters} size="sm" variant="ghost">
									Clear
								</Button>
							) : null}
							<span className="ml-auto text-muted-foreground text-xs tabular-nums">
								{filtering
									? `${shown.length} of ${all.length}`
									: `${all.length} ${all.length === 1 ? "entry" : "entries"}`}
							</span>
						</div>
					) : null}
					{body}
				</CardContent>
			</Card>
		</div>
	);
}
