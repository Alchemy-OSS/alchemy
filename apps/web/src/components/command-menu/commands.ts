import type { GameServerDto } from "@alchemy/shared/api";
import { GAMES } from "@alchemy/shared/games";
import {
	hasPermission,
	type ServerAccess,
	serverAccess,
} from "@alchemy/shared/permissions";
import { supportsWorlds } from "@alchemy/shared/worlds";
import { BRAND } from "@/lib/branding";
import { canSeeTab } from "@/lib/panel/access";
import { canForceKill, visiblePowerActions } from "@/lib/panel/live-state";
import { routes } from "@/lib/routes";
import { getStatusView } from "@/lib/server-status";
import { trialHoursUsedUp } from "@/lib/trial";
import { rankEntries } from "./rank";
import { RECENT_LIMIT } from "./recent";

/**
 * What the command menu offers: servers, panel tabs, server actions and
 * pages, built from data already in the query cache. Actions are hidden
 * with the same checks the panel uses (permissions, state). These only
 * decide what to show; the API enforces every permission itself.
 */

export type ServerAction =
	| "backup"
	| "console"
	| "copy-address"
	| "kill"
	| "restart"
	| "sleep"
	| "start"
	| "stop"
	| "wake";

export type CommandGroupId =
	| "account"
	| "actions"
	| "help"
	| "pages"
	| "servers"
	| "tabs";

export type CommandIcon =
	| "account"
	| "activity"
	| "assistant"
	| "audit"
	| "backup"
	| "console"
	| "copy"
	| "dashboard"
	| "data"
	| "deploy"
	| "docs"
	| "files"
	| "key"
	| "kill"
	| "mods"
	| "operator"
	| "overview"
	| "players"
	| "restart"
	| "schedules"
	| "server"
	| "settings"
	| "sftp"
	| "sleep"
	| "start"
	| "status"
	| "stop"
	| "support"
	| "wake"
	| "worlds";

export type CommandRun =
	| { kind: "navigate"; href: string }
	/** A full-page load of another of our own sites (the docs), in this tab. */
	| { kind: "site"; href: string }
	| { action: ServerAction; kind: "action"; serverId: string };

export interface CommandEntry {
	/** Secondary text shown after the label (server name, status). */
	detail?: string;
	group: CommandGroupId;
	icon: CommandIcon;
	/** Stable id, also used for the recent list. */
	id: string;
	/** Hidden words that also find the entry. */
	keywords: readonly string[];
	label: string;
	run: CommandRun;
	serverId?: string;
}

/** Actions that ask first, with the panel's confirm wording. */
export const CONFIRM_ACTIONS: ReadonlySet<ServerAction> = new Set([
	"kill",
	"sleep",
	"stop",
]);

const TABS = [
	{ icon: "overview", label: "Overview", segment: "" },
	{ icon: "console", label: "Console", segment: "console" },
	{ icon: "files", label: "Files", segment: "files" },
	{ icon: "players", label: "Players", segment: "players" },
	{ icon: "mods", label: "Mods", segment: "mods" },
	{ icon: "backup", label: "Backups", segment: "backups" },
	{ icon: "schedules", label: "Schedules", segment: "schedules" },
	{ icon: "worlds", label: "Worlds", segment: "worlds" },
	{ icon: "activity", label: "Activity", segment: "activity" },
	{ icon: "assistant", label: `Ask ${BRAND.name}`, segment: "assistant" },
	{ icon: "settings", label: "Settings", segment: "settings" },
] as const satisfies readonly {
	icon: CommandIcon;
	label: string;
	segment: string;
}[];

const TAB_KEYWORDS: Record<string, readonly string[]> = {
	activity: ["log", "history", "crashes"],
	assistant: ["ai", "assistant", "chat", "help"],
	backups: ["restore", "snapshot"],
	console: ["terminal", "logs", "command"],
	files: ["file manager", "editor", "upload"],
	mods: ["plugins", "modpacks", "workshop"],
	players: ["ban", "kick", "whitelist", "op"],
	schedules: ["cron", "tasks", "automation"],
	settings: ["members", "domains", "ports", "plan", "variables"],
	worlds: ["maps", "levels"],
};

const ACTION_VIEWS: Record<
	ServerAction,
	{ icon: CommandIcon; keywords: readonly string[]; label: string }
> = {
	backup: {
		icon: "backup",
		keywords: ["backup", "snapshot", "save"],
		label: "Make a backup",
	},
	console: {
		icon: "console",
		keywords: ["command", "terminal", "run"],
		label: "Open console",
	},
	"copy-address": {
		icon: "copy",
		keywords: ["ip", "join", "connect", "address"],
		label: "Copy connect address",
	},
	kill: {
		icon: "kill",
		keywords: ["force", "terminate", "kill"],
		label: "Force kill",
	},
	restart: {
		icon: "restart",
		keywords: ["reboot", "reload"],
		label: "Restart",
	},
	sleep: {
		icon: "sleep",
		// People coming from the old wording still find it.
		keywords: ["hibernate", "pause", "scale to zero"],
		label: "Sleep",
	},
	start: {
		icon: "start",
		keywords: ["boot", "run", "power on"],
		label: "Start",
	},
	stop: { icon: "stop", keywords: ["shut down", "power off"], label: "Stop" },
	wake: { icon: "wake", keywords: ["resume", "wake up"], label: "Wake" },
};

/** Order of actions in the menu: the likely next step first. */
const ACTION_ORDER: readonly ServerAction[] = [
	"wake",
	"start",
	"restart",
	"stop",
	"console",
	"copy-address",
	"backup",
	"sleep",
	"kill",
];

/** Customer words for a server's state ("asleep", never "hibernated"). */
export function statusLabel(server: GameServerDto): string {
	if (server.status === "hibernated") {
		return "Asleep";
	}
	if (server.status === "hibernating") {
		return "Going to sleep";
	}
	return getStatusView(server.status, server.powerState).label;
}

/** Whether the agent tunnel is up (same rule as the panel's `agentAvailable`). */
function agentUp(server: GameServerDto): boolean {
	return server.agentConnected && server.status !== "hibernated";
}

/**
 * Actions the signed-in user may run on `server` right now. Mirrors the
 * panel header: power actions need the `power` permission and a running
 * VM, Wake needs a sleeping server with free hours left, backups need
 * `backups` and a reachable agent, the console needs `console.read`.
 */
export function availableServerActions(server: GameServerDto): ServerAction[] {
	const access: ServerAccess = serverAccess(server);
	const can = (permission: Parameters<typeof hasPermission>[1]) =>
		hasPermission(access, permission);
	const actions = new Set<ServerAction>();
	const live = server.status === "active" && agentUp(server);

	if (can("power")) {
		if (server.status === "hibernated" && !trialHoursUsedUp(server)) {
			actions.add("wake");
		}
		if (live) {
			for (const action of visiblePowerActions(server.powerState)) {
				actions.add(action);
			}
			actions.add("sleep");
			if (canForceKill(server.powerState)) {
				actions.add("kill");
			}
		}
	}
	if (can("backups") && live) {
		actions.add("backup");
	}
	if (canSeeTab(access, "console")) {
		actions.add("console");
	}
	if (server.connectAddress) {
		actions.add("copy-address");
	}
	return ACTION_ORDER.filter((action) => actions.has(action));
}

/** Panel tabs the user may open on `server`, in the panel's order. */
export function visibleTabs(server: GameServerDto) {
	const access = serverAccess(server);
	return TABS.filter(
		(tab) =>
			canSeeTab(access, tab.segment) &&
			(tab.segment !== "worlds" || supportsWorlds(server.gameId))
	);
}

function serverKeywords(server: GameServerDto): string[] {
	const words = [server.slug, GAMES[server.gameId]?.name ?? ""];
	if (server.connectAddress) {
		words.push(server.connectAddress);
	}
	return words.filter(Boolean);
}

export function serverEntries(server: GameServerDto): CommandEntry[] {
	const base = routes.server(server.id);
	const keywords = serverKeywords(server);
	const entries: CommandEntry[] = [
		{
			detail: statusLabel(server),
			group: "servers",
			icon: "server",
			id: `server:${server.id}`,
			keywords,
			label: server.name,
			run: { href: base, kind: "navigate" },
			serverId: server.id,
		},
	];
	for (const tab of visibleTabs(server)) {
		entries.push({
			detail: server.name,
			group: "tabs",
			icon: tab.icon,
			id: `tab:${server.id}:${tab.segment || "overview"}`,
			keywords: [...(TAB_KEYWORDS[tab.segment] ?? []), ...keywords],
			label: tab.label,
			run: {
				href: tab.segment ? `${base}/${tab.segment}` : base,
				kind: "navigate",
			},
			serverId: server.id,
		});
	}
	for (const action of availableServerActions(server)) {
		const view = ACTION_VIEWS[action];
		entries.push({
			detail: server.name,
			group: "actions",
			icon: view.icon,
			id: `action:${server.id}:${action}`,
			keywords: [...view.keywords, ...keywords],
			label: view.label,
			run: { action, kind: "action", serverId: server.id },
			serverId: server.id,
		});
	}
	return entries;
}

export interface PageOptions {
	docsUrl: string | null;
	/** `AccountDto.isAdmin` from the cache. */
	isAdmin: boolean;
	/** `CatalogFeatures.sftp` from the cache. */
	sftp: boolean;
}

export function pageEntries(options: PageOptions): CommandEntry[] {
	const page = (
		id: string,
		group: CommandGroupId,
		icon: CommandIcon,
		label: string,
		href: string,
		keywords: readonly string[]
	): CommandEntry => ({
		group,
		icon,
		id: `page:${id}`,
		keywords,
		label,
		run: { href, kind: "navigate" },
	});
	const entries: CommandEntry[] = [
		page("dashboard", "pages", "dashboard", "Dashboard", routes.dashboard, [
			"home",
			"servers",
		]),
		page("deploy", "pages", "deploy", "Deploy a new server", routes.deploy(), [
			"create",
			"new",
			"add",
		]),
		page(
			"account-security",
			"account",
			"account",
			"Security",
			routes.accountSecurity,
			["account", "two-factor", "2fa", "sessions", "password"]
		),
		page(
			"account-api-keys",
			"account",
			"key",
			"API keys",
			routes.accountApiKeys,
			["account", "token"]
		),
	];
	if (options.sftp) {
		entries.push(
			page("account-sftp", "account", "sftp", "SFTP", routes.accountSftp, [
				"account",
				"password",
				"ftp",
			])
		);
	}
	entries.push(
		page(
			"account-audit",
			"account",
			"audit",
			"Audit log",
			routes.accountAudit,
			["account", "history", "csv"]
		),
		page(
			"account-data",
			"account",
			"data",
			"Data and deletion",
			routes.accountData,
			["account", "export", "delete account"]
		)
	);
	if (options.isAdmin) {
		entries.push(
			page("admin", "account", "operator", "Operator", routes.admin, [
				"admin",
				"fleet",
			])
		);
	}
	entries.push(
		page("support", "help", "support", "Support", routes.support, [
			"help",
			"contact",
		]),
		page("status", "help", "status", "Platform status", routes.platformStatus, [
			"outage",
			"uptime",
		])
	);
	if (options.docsUrl) {
		entries.push({
			group: "help",
			icon: "docs",
			id: "page:docs",
			keywords: ["documentation", "guide", "help"],
			label: "Docs",
			run: { href: options.docsUrl, kind: "site" },
		});
	}
	return entries;
}

/** Every entry: servers (with their tabs and actions) first, then pages. */
export function buildEntries(
	servers: readonly GameServerDto[],
	pages: PageOptions
): CommandEntry[] {
	return [
		...servers
			.filter((server) => server.status !== "deleted")
			.flatMap(serverEntries),
		...pageEntries(pages),
	];
}

/** Whether picking this entry goes into the recent list (servers, tabs, actions). */
export function isRecentWorthy(entry: CommandEntry): boolean {
	return (
		entry.group !== "pages" &&
		entry.group !== "account" &&
		entry.group !== "help"
	);
}

const SERVER_PATH = /^\/servers\/([^/?#]+)/;

/** The server id of a panel URL (`/servers/<id>/...`), or null. */
export function serverIdFromPath(pathname: string | null): string | null {
	const match = pathname ? SERVER_PATH.exec(pathname) : null;
	if (!match?.[1]) {
		return null;
	}
	try {
		return decodeURIComponent(match[1]);
	} catch {
		return null;
	}
}

/**
 * The server list from the cache, with the panel's own copy of the open
 * server (kept live by its socket) taking the place of the list's copy.
 */
export function mergeServers(
	list: readonly GameServerDto[] | undefined,
	current: GameServerDto | undefined
): GameServerDto[] {
	const servers = list ? [...list] : [];
	if (!current) {
		return servers;
	}
	const index = servers.findIndex((server) => server.id === current.id);
	if (index === -1) {
		servers.unshift(current);
	} else {
		servers[index] = current;
	}
	return servers;
}

export interface CommandSection {
	heading: string;
	id: string;
	items: CommandEntry[];
}

export interface SectionOptions {
	currentServerId: string | null;
	entries: readonly CommandEntry[];
	query: string;
	recentIds: readonly string[];
}

/** Most results shown for a search; the list scrolls, this only bounds work. */
export const RESULT_LIMIT = 50;

const GROUP_ORDER: Record<CommandGroupId, number> = {
	account: 5,
	actions: 1,
	help: 6,
	pages: 4,
	servers: 0,
	tabs: 2,
};

/**
 * What the open menu lists. With no search: recent picks, then the open
 * server's actions and tabs, every server, pages. With a search: one ranked
 * list where recent picks and the open server get a small boost.
 */
export function buildSections(options: SectionOptions): CommandSection[] {
	const { currentServerId, entries, query, recentIds } = options;
	const byId = new Map(entries.map((entry) => [entry.id, entry]));

	if (query.trim()) {
		const recentRank = new Map(recentIds.map((id, index) => [id, index]));
		const items = rankEntries(entries, query, {
			boost: (entry) => {
				let points = 0;
				const index = recentRank.get(entry.id);
				if (index !== undefined) {
					points += (RECENT_LIMIT - index) * 3;
				}
				if (currentServerId && entry.serverId === currentServerId) {
					points += 8;
				}
				return points;
			},
			limit: RESULT_LIMIT,
			order: (entry) => GROUP_ORDER[entry.group],
		});
		return items.length ? [{ heading: "Results", id: "results", items }] : [];
	}

	const recent = recentIds
		.map((id) => byId.get(id))
		.filter((entry): entry is CommandEntry => Boolean(entry));
	const shown = new Set(recent.map((entry) => entry.id));
	const pick = (filter: (entry: CommandEntry) => boolean) =>
		entries.filter((entry) => !shown.has(entry.id) && filter(entry));
	const current = currentServerId
		? byId.get(`server:${currentServerId}`)
		: undefined;
	const onCurrent = (group: CommandGroupId) => (entry: CommandEntry) =>
		entry.group === group && entry.serverId === currentServerId;

	const sections: CommandSection[] = [
		{ heading: "Recent", id: "recent", items: recent },
		{
			heading: current ? `Actions for ${current.label}` : "Actions",
			id: "actions",
			items: currentServerId ? pick(onCurrent("actions")) : [],
		},
		{
			heading: "Go to",
			id: "tabs",
			items: currentServerId ? pick(onCurrent("tabs")) : [],
		},
		{
			heading: "Servers",
			id: "servers",
			items: pick((entry) => entry.group === "servers"),
		},
		{
			heading: "Pages",
			id: "pages",
			items: pick((entry) => entry.group === "pages"),
		},
		{
			heading: "Account",
			id: "account",
			items: pick((entry) => entry.group === "account"),
		},
		{
			heading: "Help",
			id: "help",
			items: pick((entry) => entry.group === "help"),
		},
	];
	return sections.filter((section) => section.items.length > 0);
}
