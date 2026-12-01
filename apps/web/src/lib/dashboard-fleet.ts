import type { GameServerDto } from "@alchemy/shared/api";
import { getGame } from "@alchemy/shared/games";
import { LOCATIONS } from "@alchemy/shared/plans";

import {
	type FleetBucket,
	fleetBucket,
	STATUS_FILTER_LABELS,
	STATUS_FILTERS,
	type StatusFilter,
} from "@/lib/dashboard";
import { serverGroupSection, ungroupedLast } from "@/lib/dashboard-groups";

/**
 * The servers dashboard as a fleet view: sorting, grouping, pinned servers,
 * saved display settings, selection, the row cursor and its keyboard map.
 * Pure logic; the components in `app/dashboard` stay thin.
 */

// ---- Display settings -------------------------------------------------------

export const VIEWS = ["list", "compact", "grid"] as const;
export type DashboardViewMode = (typeof VIEWS)[number];

export const VIEW_LABELS: Record<DashboardViewMode, string> = {
	compact: "Compact list",
	grid: "Grid",
	list: "List",
};

export const SORT_KEYS = [
	"name",
	"status",
	"game",
	"players",
	"active",
	"created",
] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export type SortDir = "asc" | "desc";

export const SORT_LABELS: Record<SortKey, string> = {
	active: "Last active",
	created: "Created",
	game: "Game",
	name: "Name",
	players: "Players",
	status: "Status",
};

/** The direction a sort starts in: most players, newest and latest first. */
export const DEFAULT_SORT_DIR: Record<SortKey, SortDir> = {
	active: "desc",
	created: "desc",
	game: "asc",
	name: "asc",
	players: "desc",
	status: "asc",
};

/** What each direction means for a sort, in words. */
export function sortDirLabel(key: SortKey, dir: SortDir): string {
	switch (key) {
		case "players":
			return dir === "desc" ? "Most first" : "Fewest first";
		case "active":
		case "created":
			return dir === "desc" ? "Newest first" : "Oldest first";
		case "status":
			return dir === "asc" ? "Problems first" : "Stopped first";
		default:
			return dir === "asc" ? "A to Z" : "Z to A";
	}
}

export const GROUP_KEYS = [
	"none",
	"game",
	"status",
	"location",
	"group",
] as const;
export type GroupKey = (typeof GROUP_KEYS)[number];

export const GROUP_LABELS: Record<GroupKey, string> = {
	game: "Game",
	group: "Server group",
	location: "Location",
	none: "No grouping",
	status: "Status",
};

export interface DashboardPrefs {
	/** Collapsed groups as `<group key>:<group id>`. */
	collapsed: readonly string[];
	group: GroupKey;
	/** Ids of pinned servers, oldest pin first. */
	pinned: readonly string[];
	sortDir: SortDir;
	sortKey: SortKey;
	/** The status filter last used, restored when the URL names none. */
	status: StatusFilter;
	view: DashboardViewMode;
}

export const DEFAULT_PREFS: DashboardPrefs = {
	collapsed: [],
	group: "none",
	pinned: [],
	sortDir: "asc",
	sortKey: "name",
	status: "all",
	view: "list",
};

export const PREFS_STORAGE_KEY = "alchemy.dashboard.prefs";
/** Where the view alone was kept before the other settings existed. */
export const LEGACY_VIEW_STORAGE_KEY = "alchemy.dashboard.view";

/** Keeps a damaged or hostile value from growing without bound. */
const MAX_STORED_IDS = 500;

function oneOf<T extends string>(
	options: readonly T[],
	value: unknown,
	fallback: T
): T {
	return typeof value === "string" &&
		(options as readonly string[]).includes(value)
		? (value as T)
		: fallback;
}

function stringList(value: unknown): string[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const strings = value.filter(
		(entry): entry is string => typeof entry === "string" && entry.length < 200
	);
	return [...new Set(strings)].slice(0, MAX_STORED_IDS);
}

/**
 * Display settings from storage. Anything missing or invalid falls back to
 * its default, so an old or hand-edited value can never break the page.
 */
export function parsePrefs(
	raw: string | null,
	legacyView: string | null = null
): DashboardPrefs {
	let stored: Record<string, unknown> = {};
	if (raw) {
		try {
			const parsed: unknown = JSON.parse(raw);
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				stored = parsed as Record<string, unknown>;
			}
		} catch {
			// not JSON: defaults
		}
	}
	const sortKey = oneOf(SORT_KEYS, stored.sortKey, DEFAULT_PREFS.sortKey);
	return {
		collapsed: stringList(stored.collapsed),
		group: oneOf(GROUP_KEYS, stored.group, DEFAULT_PREFS.group),
		pinned: stringList(stored.pinned),
		sortDir: oneOf(
			["asc", "desc"] as const,
			stored.sortDir,
			DEFAULT_SORT_DIR[sortKey]
		),
		sortKey,
		status: oneOf(STATUS_FILTERS, stored.status, DEFAULT_PREFS.status),
		view: oneOf(
			VIEWS,
			stored.view,
			oneOf(VIEWS, legacyView, DEFAULT_PREFS.view)
		),
	};
}

type PrefsStorage = Pick<Storage, "getItem" | "setItem">;
type Listener = () => void;

/**
 * Display settings kept in localStorage, shaped for `useSyncExternalStore`.
 * Works without storage (private mode, server render): it then only
 * remembers for as long as the page is open.
 */
export class DashboardPrefsStore {
	#prefs: DashboardPrefs;
	readonly #storage: PrefsStorage | null;
	readonly #listeners = new Set<Listener>();

	constructor(storage: PrefsStorage | null) {
		this.#storage = storage;
		this.#prefs = this.#read();
	}

	#read(): DashboardPrefs {
		try {
			return parsePrefs(
				this.#storage?.getItem(PREFS_STORAGE_KEY) ?? null,
				this.#storage?.getItem(LEGACY_VIEW_STORAGE_KEY) ?? null
			);
		} catch {
			return DEFAULT_PREFS;
		}
	}

	readonly subscribe = (listener: Listener): (() => void) => {
		this.#listeners.add(listener);
		return () => {
			this.#listeners.delete(listener);
		};
	};

	readonly getSnapshot = (): DashboardPrefs => this.#prefs;

	#emit() {
		for (const listener of this.#listeners) {
			listener();
		}
	}

	/** Change some settings and save them. */
	update(
		change:
			| Partial<DashboardPrefs>
			| ((prefs: DashboardPrefs) => Partial<DashboardPrefs>)
	) {
		const patch = typeof change === "function" ? change(this.#prefs) : change;
		const keys = Object.keys(patch) as (keyof DashboardPrefs)[];
		if (keys.every((key) => patch[key] === this.#prefs[key])) {
			return;
		}
		this.#prefs = { ...this.#prefs, ...patch };
		try {
			this.#storage?.setItem(PREFS_STORAGE_KEY, JSON.stringify(this.#prefs));
		} catch {
			// storage full or unavailable: keep the settings for this visit
		}
		this.#emit();
	}

	/** Pick up settings saved by another tab. */
	reload() {
		const next = this.#read();
		if (JSON.stringify(next) !== JSON.stringify(this.#prefs)) {
			this.#prefs = next;
			this.#emit();
		}
	}
}

/** Next sort after choosing `key`: the same key again flips the direction. */
export function nextSort(
	current: { sortDir: SortDir; sortKey: SortKey },
	key: SortKey
): { sortDir: SortDir; sortKey: SortKey } {
	if (current.sortKey === key) {
		return {
			sortDir: current.sortDir === "asc" ? "desc" : "asc",
			sortKey: key,
		};
	}
	return { sortDir: DEFAULT_SORT_DIR[key], sortKey: key };
}

/** Pin or unpin a server; ids of servers that no longer exist are dropped. */
export function togglePinned(
	pinned: readonly string[],
	id: string,
	existingIds?: ReadonlySet<string>
): string[] {
	const kept = existingIds
		? pinned.filter((entry) => existingIds.has(entry))
		: [...pinned];
	return kept.includes(id)
		? kept.filter((entry) => entry !== id)
		: [...kept, id];
}

export function toggleCollapsed(
	collapsed: readonly string[],
	groupKey: string
): string[] {
	return collapsed.includes(groupKey)
		? collapsed.filter((entry) => entry !== groupKey)
		: [...collapsed, groupKey];
}

// ---- Sorting ----------------------------------------------------------------

type SortableServer = SortableFields & Partial<Pick<GameServerDto, "group">>;

type SortableFields = Pick<
	GameServerDto,
	| "agentConnected"
	| "createdAt"
	| "gameId"
	| "id"
	| "lastSeenAt"
	| "location"
	| "name"
	| "powerState"
	| "status"
>;

/** Problems first: the order of "sort by status" and of the status groups. */
export const BUCKET_ORDER: readonly FleetBucket[] = [
	"attention",
	"busy",
	"running",
	"sleeping",
	"stopped",
];

const NAME_ORDER = new Intl.Collator("en", {
	numeric: true,
	sensitivity: "base",
});

function gameName(gameId: string): string {
	return getGame(gameId)?.shortName ?? gameId;
}

function time(iso: string | null): number {
	if (!iso) {
		return 0;
	}
	const value = new Date(iso).getTime();
	return Number.isNaN(value) ? 0 : value;
}

export interface SortOptions {
	dir: SortDir;
	key: SortKey;
	/** Pinned servers come first, whatever the sort. */
	pinned?: ReadonlySet<string>;
	/** Players online per server id; servers without a count sort last. */
	playersOnline?: (id: string) => number | null | undefined;
}

/**
 * Servers in display order. Names compare the way people read them
 * ("smp-2" before "smp-10"), ties fall back to the name and then the id, so
 * the order never flickers between two refreshes.
 */
export function sortServers<T extends SortableServer>(
	servers: readonly T[],
	{ dir, key, pinned, playersOnline }: SortOptions
): T[] {
	const sign = dir === "asc" ? 1 : -1;
	const byName = (a: T, b: T) =>
		NAME_ORDER.compare(a.name, b.name) || (a.id < b.id ? -1 : 1);
	const compare = (a: T, b: T): number => {
		switch (key) {
			case "status":
				return (
					BUCKET_ORDER.indexOf(fleetBucket(a)) -
					BUCKET_ORDER.indexOf(fleetBucket(b))
				);
			case "game":
				return NAME_ORDER.compare(gameName(a.gameId), gameName(b.gameId));
			case "players": {
				const left = playersOnline?.(a.id) ?? null;
				const right = playersOnline?.(b.id) ?? null;
				if (left === null || right === null) {
					// No count (not running): after every counted server, either way.
					if (left === right) {
						return 0;
					}
					return (left === null ? 1 : -1) * sign;
				}
				return left - right;
			}
			case "active":
				return time(a.lastSeenAt) - time(b.lastSeenAt);
			case "created":
				return time(a.createdAt) - time(b.createdAt);
			default:
				return 0;
		}
	};
	return [...servers].sort((a, b) => {
		if (pinned) {
			const pinDiff = Number(pinned.has(b.id)) - Number(pinned.has(a.id));
			if (pinDiff !== 0) {
				return pinDiff;
			}
		}
		if (key === "name") {
			return byName(a, b) * sign;
		}
		return compare(a, b) * sign || byName(a, b);
	});
}

// ---- Grouping ---------------------------------------------------------------

export interface ServerGroup<T> {
	/** Stable within a group key, e.g. "minecraft-java", "running", "fsn1". */
	id: string;
	label: string;
	servers: T[];
}

export const PINNED_GROUP_ID = "pinned";

function groupOf(
	server: SortableServer,
	group: Exclude<GroupKey, "none">
): { id: string; label: string; order: number | string } {
	if (group === "game") {
		const game = getGame(server.gameId);
		const label = game?.name ?? server.gameId;
		return { id: server.gameId, label, order: label };
	}
	if (group === "location") {
		const label = LOCATIONS[server.location]?.city ?? server.location;
		return { id: server.location, label, order: label };
	}
	if (group === "group") {
		return serverGroupSection(server);
	}
	const bucket = fleetBucket(server);
	return {
		id: bucket,
		label: STATUS_FILTER_LABELS[bucket],
		order: BUCKET_ORDER.indexOf(bucket),
	};
}

/**
 * Sorted servers split into groups; each group keeps the incoming order.
 * Pinned servers get their own first group so they stay on top. With
 * "none" there is one unnamed group (its label is "").
 */
export function groupServers<T extends SortableServer>(
	sorted: readonly T[],
	group: GroupKey,
	pinned: ReadonlySet<string> = new Set()
): ServerGroup<T>[] {
	if (group === "none") {
		return sorted.length
			? [{ id: "all", label: "", servers: [...sorted] }]
			: [];
	}
	const pinnedGroup: ServerGroup<T> = {
		id: PINNED_GROUP_ID,
		label: "Pinned",
		servers: [],
	};
	const groups = new Map<string, ServerGroup<T> & { order: number | string }>();
	for (const server of sorted) {
		if (pinned.has(server.id)) {
			pinnedGroup.servers.push(server);
			continue;
		}
		const { id, label, order } = groupOf(server, group);
		const existing = groups.get(id);
		if (existing) {
			existing.servers.push(server);
		} else {
			groups.set(id, { id, label, order, servers: [server] });
		}
	}
	let ordered = [...groups.values()]
		.sort((a, b) =>
			typeof a.order === "number" && typeof b.order === "number"
				? a.order - b.order
				: NAME_ORDER.compare(String(a.order), String(b.order))
		)
		.map(({ id, label, servers }) => ({ id, label, servers }));
	if (group === "group") {
		ordered = ungroupedLast(ordered);
	}
	return pinnedGroup.servers.length ? [pinnedGroup, ...ordered] : ordered;
}

export function collapseKey(group: GroupKey, groupId: string): string {
	return `${group}:${groupId}`;
}

/** Ids of the rows on screen, top to bottom (collapsed groups left out). */
export function visibleRowIds(
	groups: readonly ServerGroup<{ id: string }>[],
	group: GroupKey,
	collapsed: readonly string[]
): string[] {
	const ids: string[] = [];
	for (const entry of groups) {
		if (group !== "none" && collapsed.includes(collapseKey(group, entry.id))) {
			continue;
		}
		for (const server of entry.servers) {
			ids.push(server.id);
		}
	}
	return ids;
}

// ---- Row cursor and selection ----------------------------------------------

/**
 * The row the cursor lands on. Without a cursor (or when its row is gone)
 * moving down starts at the first row and moving up at the last.
 */
export function moveCursor(
	ids: readonly string[],
	current: string | null,
	delta: 1 | -1
): string | null {
	if (ids.length === 0) {
		return null;
	}
	const index = current === null ? -1 : ids.indexOf(current);
	if (index === -1) {
		return delta === 1 ? (ids[0] ?? null) : (ids.at(-1) ?? null);
	}
	const next = Math.min(ids.length - 1, Math.max(0, index + delta));
	return ids[next] ?? null;
}

export function toggleSelected(
	selected: ReadonlySet<string>,
	id: string
): Set<string> {
	const next = new Set(selected);
	if (next.has(id)) {
		next.delete(id);
	} else {
		next.add(id);
	}
	return next;
}

/**
 * Shift + click: every row from the anchor to `id` takes the state the
 * clicked row is getting. Falls back to a plain toggle without an anchor.
 */
export function selectRange(
	selected: ReadonlySet<string>,
	ids: readonly string[],
	anchor: string | null,
	id: string
): Set<string> {
	const from = anchor === null ? -1 : ids.indexOf(anchor);
	const to = ids.indexOf(id);
	if (from === -1 || to === -1) {
		return toggleSelected(selected, id);
	}
	const select = !selected.has(id);
	const next = new Set(selected);
	for (let i = Math.min(from, to); i <= Math.max(from, to); i += 1) {
		const entry = ids[i];
		if (entry === undefined) {
			continue;
		}
		if (select) {
			next.add(entry);
		} else {
			next.delete(entry);
		}
	}
	return next;
}

/** Drop selected ids that are no longer listed; same set back when none left. */
export function pruneSelected(
	selected: ReadonlySet<string>,
	existing: ReadonlySet<string>
): ReadonlySet<string> {
	let stale = false;
	for (const id of selected) {
		if (!existing.has(id)) {
			stale = true;
			break;
		}
	}
	if (!stale) {
		return selected;
	}
	return new Set([...selected].filter((id) => existing.has(id)));
}

/** "all", "some" or "none" of the rows on screen are selected. */
export function selectionState(
	selected: ReadonlySet<string>,
	ids: readonly string[]
): "all" | "some" | "none" {
	const count = ids.filter((id) => selected.has(id)).length;
	if (count === 0) {
		return "none";
	}
	return count === ids.length ? "all" : "some";
}

// ---- Keyboard ---------------------------------------------------------------

export type FleetCommand =
	| { type: "move"; delta: 1 | -1; extend: boolean }
	| { type: "open" }
	| { type: "console" }
	| { type: "power"; action: "start" | "restart" | "stop" }
	| { type: "select" }
	| { type: "selectAll" }
	| { type: "escape" }
	| { type: "search" }
	| { type: "pin" }
	| { type: "copyAddress" };

const LETTER_COMMANDS: Record<string, FleetCommand> = {
	a: { type: "copyAddress" },
	c: { type: "console" },
	o: { type: "open" },
	p: { type: "pin" },
	r: { action: "restart", type: "power" },
	s: { action: "start", type: "power" },
	t: { action: "stop", type: "power" },
	x: { type: "select" },
};

/**
 * What a key press means on the dashboard, or null when it is not ours.
 * The caller has already ruled out presses made while typing in a field.
 */
export function fleetKeyCommand(event: {
	altKey: boolean;
	ctrlKey: boolean;
	key: string;
	metaKey: boolean;
	shiftKey: boolean;
}): FleetCommand | null {
	const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
	if (event.altKey) {
		return null;
	}
	if (event.ctrlKey || event.metaKey) {
		return key === "a" && !event.shiftKey ? { type: "selectAll" } : null;
	}
	if (key === "j" || key === "ArrowDown") {
		return { delta: 1, extend: event.shiftKey, type: "move" };
	}
	if (key === "k" || key === "ArrowUp") {
		return { delta: -1, extend: event.shiftKey, type: "move" };
	}
	if (key === "/") {
		return { type: "search" };
	}
	if (event.shiftKey) {
		return null;
	}
	if (key === "Enter") {
		return { type: "open" };
	}
	if (key === "Escape") {
		return { type: "escape" };
	}
	return LETTER_COMMANDS[key] ?? null;
}

/** The shortcut list for the "?" overview. */
export const FLEET_SHORTCUTS: readonly {
	keys: readonly string[];
	label: string;
}[] = [
	{ keys: ["/"], label: "Search servers" },
	{ keys: ["J"], label: "Next server (or the down arrow)" },
	{ keys: ["K"], label: "Previous server (or the up arrow)" },
	{ keys: ["Enter"], label: "Open the server" },
	{ keys: ["C"], label: "Open its console" },
	{ keys: ["A"], label: "Copy its address" },
	{ keys: ["S"], label: "Start or wake it" },
	{ keys: ["R"], label: "Restart it" },
	{ keys: ["T"], label: "Stop it" },
	{ keys: ["P"], label: "Pin or unpin it" },
	{ keys: ["X"], label: "Select it" },
	{ keys: ["Shift", "J"], label: "Select while moving down" },
	{ keys: ["Shift", "K"], label: "Select while moving up" },
	{ keys: ["Ctrl", "A"], label: "Select every server shown" },
	{ keys: ["Esc"], label: "Clear the selection" },
];

// ---- Row details ------------------------------------------------------------

const HIBERNATE_WORDS: Record<string, string> = {
	Hibernated: "Asleep",
	Hibernating: "Going to sleep",
	Waking: "Waking up",
};

/** Status label in the product's words: servers sleep. */
export function plainStatusLabel(label: string): string {
	return HIBERNATE_WORDS[label] ?? label;
}

const GIB = 1024 ** 3;

/** "1.2 / 4 GB": memory in use of the limit, one decimal at most. */
export function memoryUseText(
	stats: { memoryBytes: number; memoryLimitBytes: number } | null | undefined
): string | null {
	if (!stats || stats.memoryLimitBytes <= 0) {
		return null;
	}
	const used = Number((stats.memoryBytes / GIB).toFixed(1));
	const limit = Number((stats.memoryLimitBytes / GIB).toFixed(1));
	return `${used} / ${limit} GB`;
}

/** "3 / 20" players, or null without a count. */
export function playersText(
	players: { max: number; online: number } | null | undefined
): string | null {
	return players ? `${players.online} / ${players.max}` : null;
}
