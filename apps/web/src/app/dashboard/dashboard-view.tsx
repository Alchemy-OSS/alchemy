"use client";

import type { GameServerDto } from "@alchemy/shared/api";
import { serverAccess } from "@alchemy/shared/permissions";
import { buttonVariants } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";

import { ComplimentaryServerLink } from "@/components/admin/complimentary-server-link";
import { Keys } from "@/components/keys";
import { XpromoBanner } from "@/components/xpromo";
import { api } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import {
	filterServers,
	matchesInOtherStatuses,
	statusCounts,
} from "@/lib/dashboard";
import {
	collapseKey,
	type DashboardPrefs,
	type DashboardViewMode,
	type GroupKey,
	groupServers,
	type SortDir,
	type SortKey,
	selectionState,
	sortServers,
	toggleCollapsed,
	togglePinned,
	visibleRowIds,
} from "@/lib/dashboard-fleet";
import { FLEET_SHORTCUTS, type FleetCommand } from "@/lib/dashboard-keys";
import { useEndEarlyView } from "@/lib/early-view";
import { canSeeTab } from "@/lib/panel/access";
import { sectionHref } from "@/lib/panel/sections";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";
import { dashboardPollInterval } from "@/lib/server-status";
import { shortcutStore } from "@/lib/shortcuts";
import { useBillingEnabled } from "@/lib/use-billing";

import { BillingSection } from "./billing-section";
import { BulkBar, FleetConfirmDialog, useFleetPower } from "./fleet-bulk";
import { BulkResultsDialog, useBulkResults } from "./fleet-groups";
import { copyAddress, listCommand, powerFromKeyboard } from "./fleet-keyboard";
import { FleetHealthLine } from "./fleet-overview";
import { FleetTop } from "./fleet-top";
import { ServerCollection } from "./server-collection";
import { useDashboardFilters } from "./use-dashboard-filters";
import { dashboardPrefsStore, useDashboardPrefs } from "./use-dashboard-prefs";
import { useFleetSelection } from "./use-fleet-selection";
import { useFleetStats } from "./use-fleet-stats";
import { useGreeting } from "./use-greeting";

const HINT_MOVE = ["J", "K"] as const;
const HINT_SELECT = ["X"] as const;
const HINT_ALL = ["?"] as const;

function selectVisibleServers(data: { servers: GameServerDto[] }) {
	return data.servers.filter((server) => server.status !== "deleted");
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
	useEndEarlyView(!servers.isPending);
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

	return (
		<div
			className={cn(
				"mx-auto w-full max-w-6xl px-4 py-10 sm:px-6",
				selected.size > 0 && "pb-28"
			)}
		>
			{/* A greeting with one line on the fleet's health, the fleet at a
			    glance, then the list: the calm order of Kinde's and Pocketsflow's
			    home pages. */}
			<div className="flex flex-wrap items-end justify-between gap-4">
				<div>
					<h1 className="font-semibold text-2xl tracking-tight">
						{greeting ?? "Servers"}
					</h1>
					<p className="mt-1 text-muted-foreground text-sm">
						{hasServers ? (
							<FleetHealthLine attention={counts.attention} />
						) : (
							"Your servers will show here."
						)}
					</p>
				</div>
				<div className="flex flex-wrap gap-2">
					{/* Operators only, once a cloud is set up for it. */}
					<ComplimentaryServerLink size="default" />
					{/* Phones have the same button in the middle of the tab bar. */}
					{hasServers ? (
						<Link
							className={cn(buttonVariants(), "hidden md:inline-flex")}
							href={routes.deploy()}
						>
							<Plus /> New server
						</Link>
					) : null}
				</div>
			</div>

			<XpromoBanner className="mt-6" />

			<FleetTop
				billingEnabled={billingEnabled}
				filters={filters}
				onGroup={onGroup}
				onGroupFilter={onGroupFilter}
				onQuery={onQuery}
				onSort={onSort}
				onStatus={onStatus}
				onView={onView}
				pending={servers.isPending}
				prefs={prefs}
				searchRef={searchRef}
				servers={all}
				stats={stats}
			/>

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
