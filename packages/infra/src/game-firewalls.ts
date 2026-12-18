/**
 * v5 B4: the shared per-game Firewalls of the CustomerBase stack
 * (./customer-base.ts). Hetzner allows 50 Firewalls per account (across
 * all projects); one per game server capped the platform at ~45 customers. CustomerBase declares
 * one Firewall per port set of the catalog games instead (games with the
 * same public ports share one, {@link sharedFirewallGroups}), and every
 * game server stage references its game's Firewall by id (`GS_FIREWALL_ID`).
 *
 * The provisioner finds the ids by label ({@link fetchGameFirewallIds},
 * customer-project token) or from `GS_GAME_FIREWALL_IDS`
 * (`minecraft-java=123,cs2=456`, {@link parseGameFirewallIdsEnv}). Pure
 * apart from the injectable fetch; import via `@alchemy/infra/game-firewalls`.
 *
 * Hetzner's Firewall limit (50) is account-wide, not per project: the
 * platform project's Control and waker Firewalls count against it too.
 */
import { creatableGames } from "@alchemy/shared/game-tier";
import type { GameDefinition, GameId } from "@alchemy/shared/games";
import { GAME_LIST, GameIdSchema } from "@alchemy/shared/games";
import { PASSED_GAME_IDS } from "@alchemy/shared/games-passed";

import type { HetznerClientOptions } from "./hetzner-api";
import { hetznerList, hetznerPost, labelSelector } from "./hetzner-api";

export const LABEL_PREFIX = "alchemy-game-cloud";
export const GAME_FIREWALL_ROLE = "game-firewall";
/** Operator override of the label lookup: `<gameId>=<firewall id>,…`. */
export const GAME_FIREWALL_IDS_ENV = "GS_GAME_FIREWALL_IDS";

const FIREWALL_ID = /^[1-9]\d{0,11}$/;
const LIST_SEPARATOR = /[,\n]/;

export type GameFirewallIds = Partial<Record<GameId, string>>;

/** Labels of a game's shared Firewall. */
export const gameFirewallLabels = (gameId: GameId): Record<string, string> => ({
	[`${LABEL_PREFIX}/game`]: gameId,
	[`${LABEL_PREFIX}/role`]: GAME_FIREWALL_ROLE,
});

/** Logical id of a game's Firewall inside the CustomerBase stack. */
export const gameFirewallResourceId = (gameId: GameId): string =>
	`GameFirewall-${gameId}`;

/**
 * The games that get a shared Firewall: every game that may run on a real
 * VM, so the games of the passed list (`@alchemy/shared/games-passed`) and
 * "bring your own game" (its ports match a passed game's, so it shares that
 * game's Firewall and adds none). The others are left out: they do not run on real VMs until their boot
 * test passes, and every Firewall takes one of Hetzner's 50.
 */
export const sharedFirewallGames = (
	games: readonly GameDefinition[] = GAME_LIST
): GameDefinition[] => creatableGames(games);

/**
 * The port set of a game's shared Firewall: its public ports as sorted
 * `protocol/port` keys. Every other rule (SFTP, ICMP, SSH) is the same on
 * every shared Firewall, so games with the same port set share one.
 */
export const firewallPortSet = (game: Pick<GameDefinition, "ports">): string =>
	[
		...new Set(
			game.ports
				.filter((port) => port.public)
				.map((port) => `${port.protocol}/${port.port}`)
		),
	]
		.sort()
		.join(",");

const PASSED_ORDER: readonly string[] = PASSED_GAME_IDS;

/** Position on the passed list, which only grows at its end. */
const passedRank = (id: string): number => {
	const index = PASSED_ORDER.indexOf(id);
	return index === -1 ? PASSED_ORDER.length : index;
};

/**
 * The games of one shared Firewall each: games with the same port set
 * ({@link firewallPortSet}) share it, so the Firewall count grows with the
 * port sets, not with the games (most steam runner games use 27015 only).
 * The first game of a group owns the Firewall (its id and labels): the
 * game that went live first, so a new game never moves a Firewall.
 */
export const sharedFirewallGroups = (
	games: readonly GameDefinition[] = sharedFirewallGames()
): GameDefinition[][] => {
	const groups = new Map<string, GameDefinition[]>();
	for (const game of games) {
		const key = firewallPortSet(game);
		groups.set(key, [...(groups.get(key) ?? []), game]);
	}
	return [...groups.values()].map((group) =>
		[...group].sort((a, b) => passedRank(a.id) - passedRank(b.id))
	);
};

/**
 * The game whose shared Firewall `gameId` uses (labels and resource id are
 * the owner's). A game outside `games` owns its own.
 */
export const firewallOwner = (
	gameId: string,
	games: readonly GameDefinition[] = sharedFirewallGames()
): string => {
	for (const group of sharedFirewallGroups(games)) {
		if (group.some((game) => game.id === gameId)) {
			return group[0]?.id ?? gameId;
		}
	}
	return gameId;
};

/** Parse `GS_GAME_FIREWALL_IDS`; throws on unknown games or bad ids. */
export const parseGameFirewallIdsEnv = (
	value: string | undefined
): GameFirewallIds => {
	const ids: GameFirewallIds = {};
	for (const item of (value ?? "").split(LIST_SEPARATOR)) {
		const trimmed = item.trim();
		if (trimmed === "") {
			continue;
		}
		const [game, id] = trimmed.split("=", 2).map((part) => part.trim());
		const gameId = GameIdSchema.safeParse(game);
		if (!gameId.success) {
			throw new Error(
				`${GAME_FIREWALL_IDS_ENV}: unknown game "${game ?? ""}" in "${trimmed}"`
			);
		}
		if (!(id && FIREWALL_ID.test(id))) {
			throw new Error(
				`${GAME_FIREWALL_IDS_ENV}: "${trimmed}" needs a numeric Hetzner firewall id`
			);
		}
		ids[gameId.data] = id;
	}
	return ids;
};

/** Render ids as `GS_GAME_FIREWALL_IDS` (sorted by game id). */
export const formatGameFirewallIdsEnv = (ids: GameFirewallIds): string =>
	Object.entries(ids)
		.filter((entry): entry is [string, string] => Boolean(entry[1]))
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([game, id]) => `${game}=${id}`)
		.join(",");

interface ApiFirewall {
	applied_to?: Array<{ server?: { id?: number } | null; type?: string }>;
	id: number;
	labels?: Record<string, string>;
}

/** Every shared game Firewall in the token's project (label lookup), by game. */
const listGameFirewalls = async (
	options: HetznerClientOptions
): Promise<Map<GameId, ApiFirewall[]>> => {
	const firewalls = await hetznerList<ApiFirewall>(
		"/firewalls",
		"firewalls",
		options,
		{
			label_selector: labelSelector({
				[`${LABEL_PREFIX}/role`]: GAME_FIREWALL_ROLE,
			}),
		}
	);
	const byGame = new Map<GameId, ApiFirewall[]>();
	for (const firewall of firewalls) {
		const game = GameIdSchema.safeParse(
			firewall.labels?.[`${LABEL_PREFIX}/game`]
		);
		if (!game.success || typeof firewall.id !== "number") {
			continue;
		}
		byGame.set(game.data, [...(byGame.get(game.data) ?? []), firewall]);
	}
	return byGame;
};

/**
 * Ids of the shared game Firewalls in the token's project, by game (label
 * lookup). A game without a Firewall is absent: its servers keep their own
 * per-server Firewall until CustomerBase is deployed. Two Firewalls for one
 * game (a half-finished migration) resolve to the lowest id, so every
 * caller agrees.
 */
export async function fetchGameFirewallIds(
	options: HetznerClientOptions
): Promise<GameFirewallIds> {
	const result: GameFirewallIds = {};
	for (const [game, firewalls] of await listGameFirewalls(options)) {
		const lowest = Math.min(...firewalls.map((firewall) => firewall.id));
		result[game] = String(lowest);
	}
	return result;
}

/** Server ids a Firewall is applied to directly (`type=server`). */
export const appliedServerIds = (firewall: {
	readonly applied_to?: ApiFirewall["applied_to"];
}): number[] =>
	(firewall.applied_to ?? [])
		.filter((item) => item.type === "server")
		.map((item) => item.server?.id)
		.filter((id): id is number => typeof id === "number");

/**
 * Servers each game's shared Firewall is applied to right now, by game
 * (sorted, unique). Game server stages attach the Firewall from their side
 * (`Server.firewalls`), so CustomerBase passes these as the Firewall's
 * `applyTo`: alchemy's Firewall reconcile detaches every server that is not
 * in `applyTo`, which would strip the Firewall from all customer servers on
 * every CustomerBase deploy.
 */
export async function fetchGameFirewallAttachments(
	options: HetznerClientOptions
): Promise<Partial<Record<GameId, number[]>>> {
	const result: Partial<Record<GameId, number[]>> = {};
	for (const [game, firewalls] of await listGameFirewalls(options)) {
		const ids = new Set(firewalls.flatMap(appliedServerIds));
		result[game] = [...ids].sort((a, b) => a - b);
	}
	return result;
}

interface ApiGameServer {
	id: number;
	labels?: Record<string, string>;
}

/**
 * The servers each game's shared Firewall must stay applied to (pure):
 * the servers it is applied to now that still exist, plus every existing
 * server labelled with that game (`alchemy-game-cloud/game`), so a server
 * that was created (or woken) but has not attached the Firewall yet is
 * kept rather than detached. A game that shares the Firewall of another
 * game ({@link firewallOwner}) counts as labelled with the owner. Sorted,
 * unique.
 */
export const gameFirewallTargets = (
	firewalls: ReadonlyMap<GameId, readonly ApiFirewall[]>,
	servers: readonly ApiGameServer[],
	ownerOf: (gameId: string) => string = firewallOwner
): Partial<Record<GameId, number[]>> => {
	const existing = new Set(servers.map((server) => server.id));
	const result: Partial<Record<GameId, number[]>> = {};
	for (const [game, list] of firewalls) {
		const ids = new Set(
			list.flatMap(appliedServerIds).filter((id) => existing.has(id))
		);
		for (const server of servers) {
			const label = server.labels?.[`${LABEL_PREFIX}/game`];
			if (label !== undefined && ownerOf(label) === game) {
				ids.add(server.id);
			}
		}
		result[game] = [...ids].sort((a, b) => a - b);
	}
	return result;
};

const listProjectServers = (options: HetznerClientOptions) =>
	hetznerList<ApiGameServer>("/servers", "servers", options);

/**
 * {@link gameFirewallTargets} from the live project (customer token): the
 * `applyTo` of CustomerBase's shared Firewalls. Read at plan time, it only
 * narrows the race with concurrent game deploys; {@link healGameFirewalls}
 * runs after the deploy and re-applies what a concurrent change lost.
 */
export async function fetchGameFirewallTargets(
	options: HetznerClientOptions
): Promise<Partial<Record<GameId, number[]>>> {
	const [firewalls, servers] = await Promise.all([
		listGameFirewalls(options),
		listProjectServers(options),
	]);
	return gameFirewallTargets(firewalls, servers);
}

export interface HealResult {
	/** `<game>:<server id>` pairs the Firewall was re-applied to. */
	readonly applied: string[];
	/** Pairs whose apply failed (message), e.g. a server deleted meanwhile. */
	readonly failed: string[];
}

/**
 * Re-apply each game's shared Firewall to every server labelled with that
 * game that does not have it (idempotent). Closes the window in which a
 * CustomerBase deploy detaches a server created or woken between its plan
 * and its reconcile: run it right after every CustomerBase deploy
 * (`scripts/heal-game-firewalls.ts`, platform workflow).
 */
export async function healGameFirewalls(
	options: HetznerClientOptions
): Promise<HealResult> {
	const [firewalls, servers] = await Promise.all([
		listGameFirewalls(options),
		listProjectServers(options),
	]);
	const applied: string[] = [];
	const failed: string[] = [];
	for (const [game, list] of firewalls) {
		const [lowest] = [...list].sort((a, b) => a.id - b.id);
		// A game that now shares another game's Firewall keeps its old one
		// only for the servers already on it; the owner's gets the new ones.
		if (!lowest || firewallOwner(game) !== game) {
			continue;
		}
		const has = new Set(appliedServerIds(lowest));
		const missing = servers.filter((server) => {
			const label = server.labels?.[`${LABEL_PREFIX}/game`];
			return (
				label !== undefined &&
				firewallOwner(label) === game &&
				!has.has(server.id)
			);
		});
		for (const server of missing) {
			try {
				// biome-ignore lint/performance/noAwaitInLoops: few servers; sequential keeps Hetzner's action queue simple
				await hetznerPost(
					`/firewalls/${lowest.id}/actions/apply_to_resources`,
					options,
					{ apply_to: [{ server: { id: server.id }, type: "server" }] }
				);
				applied.push(`${game}:${server.id}`);
			} catch (error) {
				failed.push(
					`${game}:${server.id}: ${error instanceof Error ? error.message : String(error)}`
				);
			}
		}
	}
	return { applied, failed };
}
