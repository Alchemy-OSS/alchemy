import type { MetricsResponse } from "@alchemy/shared/metrics";
import { hasPermission, serverAccess } from "@alchemy/shared/permissions";
import type { QueryClient, QueryKey } from "@tanstack/react-query";

import { api, type CatalogResponse } from "@/lib/api";
import { canSeeTab } from "@/lib/panel/access";
import { loadProgress } from "@/lib/panel/getting-started";
import {
	hasMetricsHistory,
	METRICS_RANGE_PARAM,
	OVERVIEW_METRIC_SERIES,
	parseMetricsRange,
} from "@/lib/panel/metrics";
import { normalizePath } from "@/lib/panel/paths";
import type { PlanServer } from "@/lib/panel/plan-hint";
import { fetchActivity, panelKeys } from "@/lib/panel/queries";
import {
	asServerType,
	MINECRAFT_VERSIONS_FRESH_MS,
} from "@/lib/panel/versions";
import { FILES_FRESH_MS, QUERY_FRESH_MS } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-keys";

/**
 * Loads a panel tab's data before the tab renders, so opening it costs no
 * extra round trip to the API:
 *
 * - on a hard load or deep link, the tab's data starts together with the
 *   server record instead of after it;
 * - on hover, focus or touch of a tab link, the data is there by the click.
 *
 * Every entry uses the same query key and fetcher as the tab's own
 * `useQuery`, which then reads the result from the cache.
 */

/**
 * Prefetched data counts as fresh as long as the tab would count it: repeated
 * hovers do not refetch, and the tab does not refetch what a hover just loaded.
 */
export const PREFETCH_FRESH_MS = QUERY_FRESH_MS;

interface TabQuery {
	/**
	 * Safe to start before the server record has loaded: no agent tunnel
	 * needed and readable by anyone who can open the tab.
	 */
	early?: boolean;
	/**
	 * A second query that needs this one's answer, loaded right after it
	 * (null when the answer calls for none). `server` is undefined while the
	 * server record is still unknown.
	 */
	followUp?: (
		data: unknown,
		id: string,
		server: PlanServer | undefined
	) => PlannedQuery | null;
	key: (id: string, search: URLSearchParams) => QueryKey;
	load: (id: string, search: URLSearchParams) => Promise<unknown>;
	/** The tab's own freshness for this query, when it sets one. */
	staleTime?: number;
	/** With the server known: whether the tab runs this query for it. */
	when?: (server: PlanServer, context: PrefetchContext) => boolean;
}

/** What a `when` rule may look at besides the server. */
export interface PrefetchContext {
	/** The deployment has a DNS zone, so Settings shows the Address card. */
	vanityDomains: boolean;
}

const NO_CONTEXT: PrefetchContext = { vanityDomains: false };

/** The agent tunnel is up, so console, files and backups can answer. */
function agentUp(server: PlanServer): boolean {
	return server.agentConnected && server.status !== "hibernated";
}

function isOwner(server: PlanServer): boolean {
	return serverAccess(server).role === "owner";
}

/** The Overview still shows the owner's getting-started checklist. */
function checklistOpen(server: PlanServer): boolean {
	return isOwner(server) && !loadProgress(server.id).dismissed;
}

/** May change settings: the Settings tab shows its settings cards. */
function canSettings(server: PlanServer): boolean {
	return hasPermission(serverAccess(server), "settings");
}

/** May manage members: the Settings tab shows the Members card. */
function canMembers(server: PlanServer): boolean {
	return hasPermission(serverAccess(server), "members");
}

function metricsRange(search: URLSearchParams) {
	return parseMetricsRange(search.get(METRICS_RANGE_PARAM));
}

function filesDir(search: URLSearchParams): string {
	return normalizePath(search.get("path") ?? "");
}

/**
 * The Overview suggests quiet-hours schedules when the metrics found a daily
 * window without players. The card reads the schedules list before it shows,
 * so load it right after the metrics instead of one round trip later. Only
 * for someone who may see schedules, with the server known.
 */
function quietHoursSchedules(
	data: unknown,
	id: string,
	server: PlanServer | undefined
): PlannedQuery | null {
	const metrics = data as Partial<MetricsResponse>;
	if (!(metrics.insights?.hibernateSchedule && server)) {
		return null;
	}
	if (!hasPermission(serverAccess(server), "schedules")) {
		return null;
	}
	return {
		queryFn: () => api.schedules.list(id),
		queryKey: panelKeys.schedules(id),
	};
}

/** Panel tab segment ("" = Overview) → what the tab reads when it opens. */
const TAB_QUERIES: Record<string, readonly TabQuery[]> = {
	"": [
		{
			early: true,
			key: (id) => panelKeys.jobs(id),
			load: (id) => api.jobs(id),
		},
		{
			early: true,
			// The quiet-hours card needs the schedules to know what is missing.
			followUp: quietHoursSchedules,
			key: (id, search) => panelKeys.metrics(id, metricsRange(search)),
			load: (id, search) =>
				api.metrics(id, metricsRange(search), OVERVIEW_METRIC_SERIES),
			when: (server) =>
				hasPermission(serverAccess(server), "console.read") &&
				hasMetricsHistory(server.status),
		},
		{
			// The owner's getting-started checklist ticks "Add a schedule"...
			key: (id) => panelKeys.schedules(id),
			load: (id) => api.schedules.list(id),
			when: checklistOpen,
		},
		{
			// ...and "Create a backup".
			key: (id) => panelKeys.backups(id),
			load: (id) => api.backups.list(id),
			when: (server) => checklistOpen(server) && agentUp(server),
		},
	],
	activity: [
		{
			early: true,
			key: (id) => panelKeys.activity(id),
			load: (id) => fetchActivity(id),
		},
	],
	backups: [
		{
			key: (id) => panelKeys.backups(id),
			load: (id) => api.backups.list(id),
			when: agentUp,
		},
	],
	files: [
		{
			key: (id, search) => panelKeys.files(id, filesDir(search)),
			load: (id, search) => api.files.list(id, filesDir(search)),
			staleTime: FILES_FRESH_MS,
			when: agentUp,
		},
	],
	mods: [
		{
			key: (id) => panelKeys.mods(id),
			load: (id) => api.mods.list(id),
			when: agentUp,
		},
	],
	players: [
		{
			key: (id) => panelKeys.players(id),
			load: (id) => api.players.list(id),
			when: agentUp,
		},
		{
			key: (id) => panelKeys.playerLists(id),
			load: (id) => api.players.lists(id),
			when: agentUp,
		},
	],
	schedules: [
		{
			early: true,
			key: (id) => panelKeys.schedules(id),
			load: (id) => api.schedules.list(id),
		},
	],
	settings: [
		{
			// The version form lists the releases of the server's software.
			followUp: (data) => {
				const type = asServerType((data as { type?: string }).type);
				return type
					? {
							queryFn: () => api.minecraftVersions(type),
							queryKey: queryKeys.minecraftVersions(type, false),
							staleTime: MINECRAFT_VERSIONS_FRESH_MS,
						}
					: null;
			},
			key: (id) => panelKeys.version(id),
			load: (id) => api.version.get(id),
			when: (server) =>
				server.gameId === "minecraft-java" && canSettings(server),
		},
		{
			// The SFTP card asks for the connection details only while SFTP is on.
			key: (id) => panelKeys.sftp(id),
			load: (id) => api.sftp.server(id),
			when: (server) =>
				server.sftpEnabled === true &&
				hasPermission(serverAccess(server), "files.read"),
		},
		{
			key: (id) => panelKeys.notifications(id),
			load: (id) => api.notifications.list(id),
			when: canSettings,
		},
		{
			// The Address card exists only on deployments with a DNS zone.
			key: (id) => panelKeys.domains(id),
			load: (id) => api.domains.list(id),
			when: (server, context) => context.vanityDomains && canSettings(server),
		},
		{
			key: (id) => panelKeys.members(id),
			load: (id) => api.members.list(id),
			when: canMembers,
		},
	],
	worlds: [
		{
			key: (id) => panelKeys.worlds(id),
			load: (id) => api.worlds.list(id),
			when: agentUp,
		},
	],
};

/**
 * How long the pointer must rest on a link before its data loads. Short
 * enough to finish before a click (about a quarter second after the pointer
 * arrives), long enough that sweeping across the tab row loads nothing.
 */
export const HOVER_INTENT_MS = 65;

export interface HoverIntent<T> {
	/** The pointer left: drop a load that has not started. */
	cancel: () => void;
	/** The pointer arrived: load after the dwell, unless it leaves first. */
	enter: (target: T) => void;
	/** Focus or touch, a clear intent: load at once. */
	now: (target: T) => void;
}

export function createHoverIntent<T>(
	run: (target: T) => void,
	delayMs: number = HOVER_INTENT_MS
): HoverIntent<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const cancel = () => {
		if (timer !== undefined) {
			clearTimeout(timer);
			timer = undefined;
		}
	};
	return {
		cancel,
		enter(target) {
			cancel();
			timer = setTimeout(() => {
				timer = undefined;
				run(target);
			}, delayMs);
		},
		now(target) {
			cancel();
			run(target);
		},
	};
}

/** The tab segment of a panel path: "/servers/abc/files" → "files", "/servers/abc" → "". */
export function panelTabSegment(pathname: string, id: string): string {
	const base = `/servers/${id}`;
	if (!pathname.startsWith(`${base}/`)) {
		return "";
	}
	return pathname.slice(base.length + 1).split("/")[0] ?? "";
}

export interface PlannedQuery {
	/** See {@link TabQuery.followUp}. */
	followUp?: (data: unknown) => PlannedQuery | null;
	queryFn: () => Promise<unknown>;
	queryKey: QueryKey;
	/** How long a cached answer counts as fresh (default {@link PREFETCH_FRESH_MS}). */
	staleTime?: number;
}

/**
 * What to load ahead for a tab. Without `server` (it is still loading and
 * this browser has not seen it before) only the queries marked `early`; with
 * it, or with what the browser remembers of it, everything the tab will run
 * for that server and the signed-in user.
 */
export function tabPrefetchPlan(
	segment: string,
	id: string,
	server: PlanServer | undefined,
	search: URLSearchParams = new URLSearchParams(),
	context: PrefetchContext = NO_CONTEXT
): PlannedQuery[] {
	const queries = TAB_QUERIES[segment] ?? [];
	if (server && !canSeeTab(serverAccess(server), segment)) {
		return [];
	}
	return queries
		.filter((query) =>
			server ? (query.when?.(server, context) ?? true) : query.early === true
		)
		.map((query) => {
			const { followUp, staleTime } = query;
			return {
				followUp: followUp && ((data: unknown) => followUp(data, id, server)),
				queryFn: () => query.load(id, search),
				queryKey: query.key(id, search),
				staleTime,
			};
		});
}

/** Load one planned query, then its follow-up. Never throws, never leaves an error cached. */
function runPlanned(queryClient: QueryClient, planned: PlannedQuery): void {
	const {
		followUp,
		queryFn,
		queryKey,
		staleTime = PREFETCH_FRESH_MS,
	} = planned;
	queryClient.prefetchQuery({ queryFn, queryKey, staleTime }).then(() => {
		const query = queryClient.getQueryCache().find({ exact: true, queryKey });
		if (!query) {
			return;
		}
		// A failed guess must not greet the tab with an error: drop it so the
		// tab loads the data itself, with its own retry rules.
		if (query.state.status === "error") {
			if (query.getObserversCount() === 0) {
				queryClient.removeQueries({ exact: true, queryKey });
			}
			return;
		}
		const next =
			query.state.data === undefined ? null : followUp?.(query.state.data);
		if (next) {
			runPlanned(queryClient, next);
		}
	});
}

/** The tabs with a plan above. */
export const PRELOADED_TABS: readonly string[] = Object.keys(TAB_QUERIES);

/**
 * Tabs that load nothing over the API when they open, so there is nothing to
 * load ahead: the console streams over the live socket the panel already
 * holds, and the assistant starts empty.
 */
export const TABS_WITHOUT_PRELOAD: readonly string[] = ["assistant", "console"];

/**
 * Load a folder's listing ahead of opening it, with the key and fetcher of
 * the file manager's own query.
 */
export function prefetchFilesDir(
	queryClient: QueryClient,
	id: string,
	dir: string
): void {
	const path = normalizePath(dir);
	runPlanned(queryClient, {
		queryFn: () => api.files.list(id, path),
		queryKey: panelKeys.files(id, path),
		staleTime: FILES_FRESH_MS,
	});
}

/** Run {@link tabPrefetchPlan}; never throws and never leaves an error cached. */
export function prefetchPanelTab(
	queryClient: QueryClient,
	id: string,
	segment: string,
	server: PlanServer | undefined,
	search?: URLSearchParams
): void {
	// Read from the catalog the page already holds; unknown counts as off.
	const features = queryClient.getQueryData<CatalogResponse>(
		queryKeys.catalog
	)?.features;
	const context: PrefetchContext = {
		vanityDomains: features?.vanityDomains ?? false,
	};
	for (const planned of tabPrefetchPlan(segment, id, server, search, context)) {
		runPlanned(queryClient, planned);
	}
}
