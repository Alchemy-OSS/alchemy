"use client";

import type { GameServerDto } from "@alchemy/shared/api";
import { serverAccess } from "@alchemy/shared/permissions";
import { formatCents } from "@alchemy/shared/plans";
import type { Stats } from "@alchemy/shared/protocol";
import { Button, buttonVariants } from "@alchemy/ui/components/button";
import {
	Empty,
	EmptyContent,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@alchemy/ui/components/empty";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import { cn } from "@alchemy/ui/lib/utils";
import {
	type UseQueryResult,
	useQueries,
	useQuery,
} from "@tanstack/react-query";
import { Plus } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Keys } from "@/components/keys";
import { availableActions } from "@/components/server-power-actions";
import { api } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { READY_IN, shortGameNamesSentence } from "@/lib/copy";
import {
	type DashboardFilters,
	dashboardQueryString,
	dashboardSummary,
	filterServers,
	matchesInOtherStatuses,
	parseDashboardFilters,
	type StatusFilter,
	statusCounts,
	syncFiltersFromUrl,
	wantsPlayerCount,
} from "@/lib/dashboard";
import {
	type BulkOutcome,
	FLEET_ACTION_LABELS,
	resolveRowAction,
} from "@/lib/dashboard-bulk";
import {
	collapseKey,
	type DashboardPrefs,
	type DashboardViewMode,
	FLEET_SHORTCUTS,
	type FleetCommand,
	fleetKeyCommand,
	type GroupKey,
	groupServers,
	moveCursor,
	pruneSelected,
	type ServerGroup,
	type SortDir,
	type SortKey,
	selectionState,
	selectRange,
	sortServers,
	toggleCollapsed,
	togglePinned,
	toggleSelected,
	visibleRowIds,
} from "@/lib/dashboard-fleet";
import { errorMessage } from "@/lib/errors";
import { canSeeTab } from "@/lib/panel/access";
import { isTypingTarget, sectionHref } from "@/lib/panel/sections";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";
import { dashboardPollInterval } from "@/lib/server-status";
import { shortcutStore } from "@/lib/shortcuts";
import { useBillingEnabled } from "@/lib/use-billing";

import {
	BulkBar,
	FleetConfirmDialog,
	type FleetPower,
	useFleetPower,
} from "./fleet-bulk";
import {
	BulkResultsDialog,
	GroupFilterMenu,
	useBulkResults,
} from "./fleet-groups";
import { FleetToolbar } from "./fleet-toolbar";
import {
	GroupHeader,
	ListHeader,
	ServerCard,
	type ServerItemProps,
	ServerRow,
	statsSummaryQuery,
} from "./server-items";
import { dashboardPrefsStore, useDashboardPrefs } from "./use-dashboard-prefs";

const EMPTY_STATS: ReadonlyMap<string, Stats> = new Map();
const HINT_MOVE = ["J", "K"] as const;
const HINT_SELECT = ["X"] as const;
const HINT_ALL = ["?"] as const;
/** Focus on one of these keeps Enter for itself. */
const PRESSABLE = "a, button, summary, [role='checkbox'], [role='button']";

function selectVisibleServers(data: { servers: GameServerDto[] }) {
	return data.servers.filter((server) => server.status !== "deleted");
}

function combineStats(
	results: UseQueryResult<{ stats: Stats | null }>[]
): (Stats | null)[] {
	return results.map((result) => result.data?.stats ?? null);
}

/**
 * Live numbers (players, memory) of every running server the caller may
 * read, by server id. Shares its cache with the cards' player counts.
 */
function useFleetStats(
	servers: GameServerDto[] | undefined
): ReadonlyMap<string, Stats> {
	const ids = useMemo(
		() => (servers ?? []).filter(wantsPlayerCount).map((server) => server.id),
		[servers]
	);
	const list = useQueries({
		combine: combineStats,
		queries: ids.map(statsSummaryQuery),
	});
	return useMemo(() => {
		if (ids.length === 0) {
			return EMPTY_STATS;
		}
		const map = new Map<string, Stats>();
		ids.forEach((id, index) => {
			const stats = list[index];
			if (stats) {
				map.set(id, stats);
			}
		});
		return map;
	}, [ids, list]);
}

interface CollectionProps {
	collapsed: readonly string[];
	cursor: string | null;
	data: GameServerDto[] | undefined;
	error: Error | null;
	groupKey: GroupKey;
	/** `data` after search and status filters, sorted and grouped. */
	groups: ServerGroup<GameServerDto>[];
	onClearFilters: () => void;
	onPin: (id: string) => void;
	onRetry: () => void;
	onSelect: (id: string, range: boolean) => void;
	onSelectAll: () => void;
	onShowAllStatuses: () => void;
	onSort: (sort: { sortDir: SortDir; sortKey: SortKey }) => void;
	onToggleGroup: (groupId: string) => void;
	/** Servers the search finds under other statuses (0 without a status filter). */
	otherStatusMatches: number;
	pending: boolean;
	pinned: ReadonlySet<string>;
	selected: ReadonlySet<string>;
	selection: "all" | "some" | "none";
	sort: { sortDir: SortDir; sortKey: SortKey };
	stats: ReadonlyMap<string, Stats>;
	view: DashboardViewMode;
}

function GroupBody({
	servers,
	props,
}: {
	servers: GameServerDto[];
	props: CollectionProps;
}) {
	const item = (server: GameServerDto): ServerItemProps => ({
		cursor: props.cursor === server.id,
		onPin: props.onPin,
		onSelect: props.onSelect,
		pinned: props.pinned.has(server.id),
		selected: props.selected.has(server.id),
		server,
	});
	if (props.view === "grid") {
		return (
			<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
				{servers.map((server) => (
					<ServerCard key={server.id} {...item(server)} />
				))}
			</div>
		);
	}
	return (
		<div className="divide-y border-y">
			{servers.map((server) => (
				<ServerRow
					compact={props.view === "compact"}
					key={server.id}
					stats={props.stats.get(server.id) ?? null}
					{...item(server)}
				/>
			))}
		</div>
	);
}

function ServerCollection(props: CollectionProps) {
	const { pending, error, data, groups, groupKey, view } = props;
	if (pending) {
		return (
			<div className="divide-y border-y">
				{[0, 1, 2].map((i) => (
					<div className="py-4" key={i}>
						<Skeleton className="h-5 w-full" />
					</div>
				))}
			</div>
		);
	}
	if (error || !data) {
		return (
			<Empty>
				<EmptyHeader>
					<EmptyTitle>Couldn't load your servers</EmptyTitle>
					<EmptyDescription>{errorMessage(error)}</EmptyDescription>
				</EmptyHeader>
				<EmptyContent>
					<Button onClick={props.onRetry} variant="outline">
						Try again
					</Button>
				</EmptyContent>
			</Empty>
		);
	}
	if (data.length === 0) {
		return (
			<Empty className="py-20">
				<EmptyHeader>
					<EmptyTitle>No servers yet</EmptyTitle>
					<EmptyDescription>
						Deploy a {shortGameNamesSentence()} server. Ready in {READY_IN}.
					</EmptyDescription>
				</EmptyHeader>
				<EmptyContent>
					<Link className={buttonVariants()} href={routes.deploy()}>
						<Plus /> Deploy a server
					</Link>
				</EmptyContent>
			</Empty>
		);
	}
	if (groups.length === 0) {
		const others = props.otherStatusMatches;
		return (
			<Empty className="py-16">
				<EmptyHeader>
					<EmptyTitle>No servers match</EmptyTitle>
					<EmptyDescription>
						{others > 0
							? `${others} server${others === 1 ? " matches" : "s match"} under other statuses.`
							: "Try another search or filter."}
					</EmptyDescription>
				</EmptyHeader>
				<EmptyContent>
					{others > 0 ? (
						<Button onClick={props.onShowAllStatuses} variant="outline">
							Show all statuses
						</Button>
					) : (
						<Button onClick={props.onClearFilters} variant="outline">
							Clear filters
						</Button>
					)}
				</EmptyContent>
			</Empty>
		);
	}
	return (
		<div className={cn(view === "grid" ? null : "-mx-2")}>
			{view === "grid" ? null : (
				<ListHeader
					onSelectAll={props.onSelectAll}
					onSort={props.onSort}
					selection={props.selection}
					sort={props.sort}
				/>
			)}
			<div className={groupKey === "none" ? undefined : "space-y-4"}>
				{groups.map((group) => {
					const folded =
						groupKey !== "none" &&
						props.collapsed.includes(collapseKey(groupKey, group.id));
					return (
						<section aria-label={group.label || undefined} key={group.id}>
							{groupKey === "none" ? null : (
								<GroupHeader
									collapsed={folded}
									count={group.servers.length}
									id={group.id}
									label={group.label}
									onToggle={props.onToggleGroup}
								/>
							)}
							{folded ? null : (
								<GroupBody props={props} servers={group.servers} />
							)}
						</section>
					);
				})}
			</div>
		</div>
	);
}

/** Search and status from the URL, kept in step with it. */
function useDashboardFilters() {
	const searchParams = useSearchParams();
	const [filters, setFilters] = useState<DashboardFilters>(() =>
		parseDashboardFilters(searchParams)
	);
	// Mirror search + status in the URL without a navigation (shareable, reload safe).
	useEffect(() => {
		const next = `${window.location.pathname}${dashboardQueryString(filters)}`;
		if (`${window.location.pathname}${window.location.search}` !== next) {
			window.history.replaceState(window.history.state, "", next);
		}
	}, [filters]);
	// Adopt the URL's filters after a navigation that keeps this view mounted
	// (header link to bare /dashboard, back/forward). Ignore stale router
	// updates from our own replaceState that the address bar has moved past.
	const urlQuery = searchParams.toString();
	useEffect(() => {
		const current = new URLSearchParams(window.location.search).toString();
		if (current !== urlQuery) {
			return;
		}
		const fromUrl = parseDashboardFilters(new URLSearchParams(urlQuery));
		setFilters((prev) => syncFiltersFromUrl(prev, fromUrl));
	}, [urlQuery]);
	const onQuery = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setFilters((prev) => ({ ...prev, q: event.target.value })),
		[]
	);
	const onStatus = useCallback((status: StatusFilter) => {
		setFilters((prev) => ({ ...prev, status }));
	}, []);
	const clearFilters = useCallback(
		() => setFilters({ q: "", status: "all" }),
		[]
	);
	const showAllStatuses = useCallback(
		() => setFilters((prev) => ({ ...prev, status: "all" })),
		[]
	);
	const onGroupFilter = useCallback(
		(group: string) => setFilters((prev) => ({ ...prev, group })),
		[]
	);
	return {
		clearFilters,
		filters,
		onGroupFilter,
		onQuery,
		onStatus,
		showAllStatuses,
	};
}

/** Which servers are ticked, and the row the keyboard points at. */
function useFleetSelection(rowIds: readonly string[]) {
	const [selected, setSelected] = useState<ReadonlySet<string>>(
		() => new Set<string>()
	);
	const [cursor, setCursor] = useState<string | null>(null);
	const anchor = useRef<string | null>(null);

	// Only rows on screen stay selected: an action never reaches a server
	// that a filter or a folded group hides.
	useEffect(() => {
		setSelected((prev) => pruneSelected(prev, new Set(rowIds)));
	}, [rowIds]);

	const select = useCallback(
		(id: string, range: boolean) => {
			const from = anchor.current;
			anchor.current = id;
			setSelected((prev) =>
				range ? selectRange(prev, rowIds, from, id) : toggleSelected(prev, id)
			);
		},
		[rowIds]
	);
	const selectAll = useCallback(() => {
		setSelected((prev) =>
			selectionState(prev, rowIds) === "all" ? new Set() : new Set(rowIds)
		);
	}, [rowIds]);
	const clear = useCallback(() => setSelected(new Set()), []);
	/** Move the cursor; with `extend` the rows it leaves and reaches get ticked. */
	const move = useCallback(
		(delta: 1 | -1, extend: boolean) => {
			const next = moveCursor(rowIds, cursor, delta);
			if (next === null) {
				return;
			}
			if (extend) {
				setSelected((prev) => {
					const grown = new Set(prev);
					if (cursor !== null && rowIds.includes(cursor)) {
						grown.add(cursor);
					}
					grown.add(next);
					return grown;
				});
			}
			anchor.current = next;
			setCursor(next);
		},
		[cursor, rowIds]
	);
	/** After an action: keep only the servers it failed on, ready to retry. */
	const keepFailed = useCallback((outcome: BulkOutcome<GameServerDto>) => {
		const failed = new Set(outcome.failed.map((entry) => entry.server.id));
		setSelected((prev) =>
			prev.size === 0 ? prev : new Set([...prev].filter((id) => failed.has(id)))
		);
	}, []);
	return {
		clear,
		cursor: cursor !== null && rowIds.includes(cursor) ? cursor : null,
		keepFailed,
		move,
		select,
		selectAll,
		selected,
		setCursor,
	};
}

async function copyAddress(server: GameServerDto) {
	if (!server.connectAddress) {
		toast.message(`${server.name} has no address yet`);
		return;
	}
	try {
		await navigator.clipboard.writeText(server.connectAddress);
		toast.success(`Copied ${server.connectAddress}`);
	} catch {
		toast.error("Could not access the clipboard");
	}
}

/** S, R or T: on the ticked servers when there are any, else on the cursor row. */
function powerFromKeyboard(
	wanted: "start" | "restart" | "stop",
	selectedServers: readonly GameServerDto[],
	cursorServer: GameServerDto | null,
	power: FleetPower
) {
	const word = FLEET_ACTION_LABELS[wanted].toLowerCase();
	if (selectedServers.length > 0) {
		const sent =
			power.request(wanted, selectedServers) ||
			(wanted === "start" && power.request("wake", selectedServers));
		if (!sent) {
			toast.message(`None of the selected servers can ${word} right now`);
		}
		return;
	}
	if (!cursorServer) {
		return;
	}
	const action = resolveRowAction(wanted, availableActions(cursorServer));
	if (!(action && power.request(action, [cursorServer]))) {
		toast.message(`${cursorServer.name} cannot ${word} right now`);
	}
}

/**
 * The list command a key press asks for, or null when the list should leave
 * it alone: typing, an IME, a held action key, or Enter on a control.
 */
function listCommand(
	event: KeyboardEvent,
	search: HTMLInputElement | null
): ReturnType<typeof fleetKeyCommand> {
	if (event.defaultPrevented || event.isComposing) {
		return null;
	}
	const target = event.target as HTMLElement | null;
	if (isTypingTarget(target)) {
		// Esc in the search box hands the keyboard back to the list.
		if (event.key === "Escape" && target === search) {
			search?.blur();
		}
		return null;
	}
	const command = fleetKeyCommand(event);
	// A held key only moves the cursor; it never repeats an action.
	if (!command || (event.repeat && command.type !== "move")) {
		return null;
	}
	if (event.key === "Enter" && target?.closest?.(PRESSABLE)) {
		return null;
	}
	return command;
}

export function DashboardView() {
	const { data: session } = authClient.useSession();
	const router = useRouter();
	const prefs = useDashboardPrefs();
	const searchRef = useRef<HTMLInputElement | null>(null);
	const listRef = useRef<HTMLDivElement | null>(null);

	const servers = useQuery({
		queryFn: api.listServers,
		queryKey: queryKeys.servers,
		// Adaptive (v3 U10): fast only while a server is changing, never in a hidden tab.
		refetchInterval: (query) =>
			dashboardPollInterval(query.state.data?.servers),
		refetchIntervalInBackground: false,
		select: selectVisibleServers,
	});
	const billingEnabled = useBillingEnabled();
	const { refetch } = servers;
	const retry = useCallback(() => refetch(), [refetch]);
	const {
		clearFilters,
		filters,
		onGroupFilter,
		onQuery,
		onStatus,
		showAllStatuses,
	} = useDashboardFilters();

	const all = servers.data;
	const stats = useFleetStats(all);
	const pinned = useMemo(() => new Set(prefs.pinned), [prefs.pinned]);
	const groups = useMemo(() => {
		const sorted = sortServers(all ? filterServers(all, filters) : [], {
			dir: prefs.sortDir,
			key: prefs.sortKey,
			pinned,
			playersOnline: (id) => stats.get(id)?.players?.online,
		});
		return groupServers(sorted, prefs.group, pinned);
	}, [all, filters, pinned, prefs.group, prefs.sortDir, prefs.sortKey, stats]);
	const rowIds = useMemo(
		() => visibleRowIds(groups, prefs.group, prefs.collapsed),
		[groups, prefs.collapsed, prefs.group]
	);
	const selection = useFleetSelection(rowIds);
	const { cursor, selected } = selection;
	const selectedServers = useMemo(
		() => (all ?? []).filter((server) => selected.has(server.id)),
		[all, selected]
	);
	const playersOnline = useCallback(
		(id: string) => stats.get(id)?.players?.online ?? 0,
		[stats]
	);
	const bulkResults = useBulkResults();
	const power = useFleetPower({
		onDone: selection.keepFailed,
		playersOnline,
		results: bulkResults,
	});

	const onSort = useCallback(
		(sort: { sortDir: SortDir; sortKey: SortKey }) =>
			dashboardPrefsStore().update(sort),
		[]
	);
	const onGroup = useCallback(
		(group: GroupKey) => dashboardPrefsStore().update({ group }),
		[]
	);
	const onView = useCallback(
		(view: DashboardViewMode) => dashboardPrefsStore().update({ view }),
		[]
	);
	const onToggleGroup = useCallback(
		(groupId: string) =>
			dashboardPrefsStore().update((current: DashboardPrefs) => ({
				collapsed: toggleCollapsed(
					current.collapsed,
					collapseKey(current.group, groupId)
				),
			})),
		[]
	);
	const onPin = useCallback(
		(id: string) => {
			const existing = new Set((all ?? []).map((server) => server.id));
			dashboardPrefsStore().update((current: DashboardPrefs) => ({
				pinned: togglePinned(current.pinned, id, existing),
			}));
		},
		[all]
	);

	// The keyboard: J and K move a cursor over the rows, letters act on it.
	const onCommand = useCallback(
		(command: FleetCommand) => {
			const cursorServer =
				(cursor && all?.find((server) => server.id === cursor)) || null;
			switch (command.type) {
				case "move":
					selection.move(command.delta, command.extend);
					break;
				case "search":
					searchRef.current?.focus();
					searchRef.current?.select();
					break;
				case "selectAll":
					selection.selectAll();
					break;
				case "escape":
					if (selected.size > 0) {
						selection.clear();
					} else {
						selection.setCursor(null);
					}
					break;
				case "select":
					if (cursorServer) {
						selection.select(cursorServer.id, false);
					}
					break;
				case "open":
					if (cursorServer) {
						router.push(routes.server(cursorServer.id));
					}
					break;
				case "console":
					if (!cursorServer) {
						break;
					}
					if (canSeeTab(serverAccess(cursorServer), "console")) {
						router.push(
							sectionHref(routes.server(cursorServer.id), "console") as Route
						);
					} else {
						toast.message(
							`You cannot open the console of ${cursorServer.name}`
						);
					}
					break;
				case "pin":
					if (cursorServer) {
						onPin(cursorServer.id);
					}
					break;
				case "copyAddress":
					if (cursorServer) {
						copyAddress(cursorServer);
					}
					break;
				case "power":
					powerFromKeyboard(
						command.action,
						selectedServers,
						cursorServer,
						power
					);
					break;
				default:
					break;
			}
		},
		[all, cursor, onPin, power, router, selected, selectedServers, selection]
	);
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			const command = listCommand(event, searchRef.current);
			if (!command) {
				return;
			}
			if (command.type !== "escape") {
				event.preventDefault();
			}
			onCommand(command);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onCommand]);
	useEffect(
		() =>
			shortcutStore.register({
				heading: "Servers",
				id: "dashboard",
				items: FLEET_SHORTCUTS,
				order: 100,
			}),
		[]
	);
	// Keep the cursor row in view.
	useEffect(() => {
		if (cursor) {
			listRef.current
				?.querySelector(`[data-server-id="${CSS.escape(cursor)}"]`)
				?.scrollIntoView({ block: "nearest" });
		}
	}, [cursor]);

	const hasServers = (all?.length ?? 0) > 0;
	const counts = useMemo(() => statusCounts(all ?? []), [all]);
	const greeting = useGreeting(session?.user.name);
	const onShowAttention = useCallback(() => onStatus("attention"), [onStatus]);

	return (
		<div
			className={cn(
				"mx-auto w-full max-w-6xl px-4 py-10 sm:px-6",
				selected.size > 0 && "pb-28"
			)}
		>
			{/* A greeting, the fleet at a glance, one line on its health, then the
			    list: the calm order of Kinde's and Pocketsflow's home pages. */}
			<div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
				<div>
					<h1 className="font-semibold text-2xl tracking-tight">
						{greeting ?? "Servers"}
					</h1>
					<p className="mt-1 text-muted-foreground text-sm">
						{hasServers
							? "Here is how your servers are doing."
							: "Your servers will show here."}
					</p>
				</div>
				{hasServers ? (
					<Link className={buttonVariants()} href={routes.deploy()}>
						<Plus /> New server
					</Link>
				) : null}
			</div>

			{all && hasServers ? (
				<div>
					<FleetOverview
						billingEnabled={billingEnabled}
						counts={counts}
						onShowAttention={onShowAttention}
						servers={all}
						stats={stats}
					/>
					<h2 className="mt-10 mb-4 font-medium text-[15px]">Servers</h2>
					<FleetToolbar
						counts={counts}
						filters={filters}
						groupFilter={
							<GroupFilterMenu
								onChange={onGroupFilter}
								servers={all}
								value={filters.group ?? ""}
							/>
						}
						onGroup={onGroup}
						onQuery={onQuery}
						onSort={onSort}
						onStatus={onStatus}
						onView={onView}
						prefs={prefs}
						searchRef={searchRef}
					/>
				</div>
			) : null}

			<div className="mt-6" ref={listRef}>
				<ServerCollection
					collapsed={prefs.collapsed}
					cursor={cursor}
					data={all}
					error={servers.error}
					groupKey={prefs.group}
					groups={groups}
					onClearFilters={clearFilters}
					onPin={onPin}
					onRetry={retry}
					onSelect={selection.select}
					onSelectAll={selection.selectAll}
					onShowAllStatuses={showAllStatuses}
					onSort={onSort}
					onToggleGroup={onToggleGroup}
					otherStatusMatches={
						all && groups.length === 0
							? matchesInOtherStatuses(all, filters)
							: 0
					}
					pending={servers.isPending}
					pinned={pinned}
					selected={selected}
					selection={selectionState(selected, rowIds)}
					sort={prefs}
					stats={stats}
					view={prefs.view}
				/>
			</div>

			{hasServers ? (
				<p className="mt-4 hidden items-center gap-1.5 text-[12px] text-muted-foreground md:flex">
					<Keys keys={HINT_MOVE} /> move
					<Keys className="ml-2" keys={HINT_SELECT} /> select
					<Keys className="ml-2" keys={HINT_ALL} /> all shortcuts
				</p>
			) : null}

			{billingEnabled ? <BillingSection /> : null}

			{selectedServers.length > 0 ? (
				<BulkBar
					allSelected={selectionState(selected, rowIds) === "all"}
					onClear={selection.clear}
					onSelectAll={selection.selectAll}
					power={power}
					results={bulkResults}
					selected={selectedServers}
					servers={all ?? []}
				/>
			) : null}
			<FleetConfirmDialog power={power} />
			<BulkResultsDialog state={bulkResults} />
		</div>
	);
}

/** "Good morning, Sam", by the visitor's own clock; null before it is known. */
function useGreeting(name: string | undefined): string | null {
	const [hour, setHour] = useState<number | null>(null);
	// The server does not know the visitor's time zone: read the clock in the browser.
	useEffect(() => setHour(new Date().getHours()), []);
	if (!name || hour === null) {
		return null;
	}
	const [first] = name.split(" ");
	if (hour < 5 || hour >= 18) {
		return `Good evening, ${first}`;
	}
	return hour < 12 ? `Good morning, ${first}` : `Good afternoon, ${first}`;
}

/** Players online across the fleet; null while no server reports a count. */
function onlinePlayers(stats: ReadonlyMap<string, Stats>): number | null {
	let players = 0;
	let counted = false;
	for (const entry of stats.values()) {
		if (entry.players) {
			players += entry.players.online;
			counted = true;
		}
	}
	return counted ? players : null;
}

/** Colour of each tile's dot: the same colours the status badges use. */
const TILE_DOT = {
	asleep: "bg-[oklch(0.65_0.15_265)]",
	month: "bg-[oklch(0.8_0.14_75)]",
	players: "bg-[oklch(0.72_0.17_330)]",
	running: "bg-success",
} as const;

function Tile({
	dot,
	label,
	value,
}: {
	dot: keyof typeof TILE_DOT;
	label: string;
	value: string;
}) {
	return (
		<div className="rounded-xl bg-muted/60 px-4 py-3.5 dark:bg-muted">
			<p className="flex items-center gap-2 text-[13px] text-muted-foreground">
				<span
					aria-hidden
					className={cn("size-1.5 rounded-full", TILE_DOT[dot])}
				/>
				{label}
			</p>
			<p className="mt-1.5 font-[450] text-2xl tabular-nums tracking-[-0.03em]">
				{value}
			</p>
		</div>
	);
}

/** The fleet in four numbers, in soft tiles with no borders. */
function FleetTiles({
	counts,
	monthlyCents,
	players,
}: {
	counts: Record<StatusFilter, number>;
	/** Null when billing is off. */
	monthlyCents: number | null;
	players: number | null;
}) {
	return (
		<div className="mt-8 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
			<Tile
				dot="running"
				label="Running"
				value={`${counts.running} of ${counts.all}`}
			/>
			<Tile dot="asleep" label="Asleep" value={String(counts.sleeping)} />
			<Tile
				dot="players"
				label="Players online"
				value={players === null ? "–" : String(players)}
			/>
			{monthlyCents === null ? (
				<Tile dot="month" label="In progress" value={String(counts.busy)} />
			) : (
				<Tile
					dot="month"
					label="This month, about"
					value={formatCents(monthlyCents)}
				/>
			)}
		</div>
	);
}

/** The tiles and the health line above the server list. */
function FleetOverview({
	billingEnabled,
	counts,
	onShowAttention,
	servers,
	stats,
}: {
	billingEnabled: boolean;
	counts: Record<StatusFilter, number>;
	onShowAttention: () => void;
	servers: GameServerDto[];
	stats: ReadonlyMap<string, Stats>;
}) {
	return (
		<>
			<FleetTiles
				counts={counts}
				monthlyCents={
					dashboardSummary(servers, billingEnabled).estimatedMonthlyCents
				}
				players={onlinePlayers(stats)}
			/>
			<HealthNote attention={counts.attention} onShow={onShowAttention} />
		</>
	);
}

/** One line on the fleet's health, like Kinde's "all look good" notice. */
function HealthNote({
	attention,
	onShow,
}: {
	attention: number;
	onShow: () => void;
}) {
	if (attention === 0) {
		return (
			<p className="mt-3 flex items-center gap-2 rounded-xl bg-success/10 px-4 py-2.5 text-[13px] text-[oklch(0.45_0.13_150)] dark:text-success">
				<span aria-hidden className="size-1.5 rounded-full bg-success" />
				All servers look healthy.
			</p>
		);
	}
	return (
		<p className="mt-3 flex items-center gap-2 rounded-xl bg-destructive/10 px-4 py-2.5 text-[13px] text-destructive">
			<span aria-hidden className="size-1.5 rounded-full bg-destructive" />
			{attention} server{attention === 1 ? " needs" : "s need"} attention.
			<button
				className="font-medium underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
				onClick={onShow}
				type="button"
			>
				Show {attention === 1 ? "it" : "them"}
			</button>
		</p>
	);
}

async function fetchCustomerState() {
	const { data, error } = await authClient.customer.state();
	if (error) {
		throw new Error(error.message ?? "Billing unavailable");
	}
	return data;
}

function billingDescription(
	state: "pending" | "error" | "success",
	subscriptionCount: number
): string {
	if (state === "pending") {
		return "Loading billing details…";
	}
	if (state === "error") {
		return "Billing details are unavailable right now.";
	}
	if (subscriptionCount > 0) {
		return `${subscriptionCount} active subscription${subscriptionCount === 1 ? "" : "s"}. Invoices and payment methods are in the billing portal.`;
	}
	return "No active subscriptions.";
}

function BillingSection() {
	const customer = useQuery({
		queryFn: fetchCustomerState,
		queryKey: ["billing", "customer-state"],
		retry: false,
		staleTime: 60_000,
	});
	const [opening, setOpening] = useState(false);
	const subscriptions = customer.data?.activeSubscriptions ?? [];

	const openPortal = useCallback(async () => {
		setOpening(true);
		try {
			const { error } = await authClient.customer.portal();
			if (error) {
				toast.error(error.message ?? "Could not open the billing portal");
			}
		} catch (error) {
			toast.error(errorMessage(error, "Could not open the billing portal"));
		} finally {
			setOpening(false);
		}
	}, []);

	return (
		<section
			aria-labelledby="billing-heading"
			className="mt-16 flex flex-col justify-between gap-4 border-t pt-6 sm:flex-row sm:items-center"
		>
			<div>
				<h2 className="font-medium text-sm" id="billing-heading">
					Billing
				</h2>
				<p className="mt-0.5 text-[13px] text-muted-foreground">
					{billingDescription(customer.status, subscriptions.length)}
				</p>
			</div>
			<Button
				disabled={opening}
				onClick={openPortal}
				size="sm"
				variant="outline"
			>
				Open billing portal
			</Button>
		</section>
	);
}
