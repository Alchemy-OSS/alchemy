import { GAMES, type GameId } from "@alchemy/shared/games";
import {
	PLAYER_ACTIONS,
	type Player,
	type PlayerAction,
	type PlayerActionInput,
} from "@alchemy/shared/players";

/** Players tab helpers (F3). */

export const PLAYER_ACTION_LABELS: Record<PlayerAction, string> = {
	ban: "Ban",
	deop: "Remove operator",
	kick: "Kick",
	op: "Make operator",
	pardon: "Unban",
	whitelist_add: "Add to whitelist",
	whitelist_remove: "Remove from whitelist",
};

/** Actions that disconnect the player and ask for a reason first. */
export const DESTRUCTIVE_ACTIONS: ReadonlySet<PlayerAction> = new Set([
	"kick",
	"ban",
]);

/** Actions offered on an online player's row (pardon makes no sense there). */
export function rowActions(gameId: GameId): PlayerAction[] {
	return PLAYER_ACTIONS[gameId].filter((action) => action !== "pardon");
}

/**
 * Whether the Players tab is only a list: a `generic` game (Rust, Valheim,
 * Project Zomboid) reports its players over A2S but takes no player
 * command, so it has no actions, no messages and no list files.
 */
export function playersReadOnly(gameId: GameId): boolean {
	return GAMES[gameId].family === "generic";
}

/**
 * Why the online list is empty-handed: the game is not running or, for a
 * game listed over A2S alone, it does not answer the Steam query.
 */
export function noPlayerListText(gameId: GameId): string {
	if (!playersReadOnly(gameId)) {
		return "The player list is available while the game is running.";
	}
	const valheim =
		gameId === "valheim"
			? " Valheim only answers it with List publicly on."
			: "";
	return `The player list shows up while the game is running and answers the Steam query.${valheim}`;
}

/** "1 player online", "3 players online". */
export function playersOnlineText(online: number): string {
	return `${online} ${online === 1 ? "player" : "players"} online`;
}

/**
 * What to say about the players the game counts but does not name (many
 * games send blank names over A2S), or null when every one has a row.
 */
export function unnamedPlayersText(
	online: number,
	named: number
): string | null {
	const unnamed = online - named;
	if (unnamed <= 0) {
		return null;
	}
	if (named === 0) {
		return "The game reports how many players are online, but not their names.";
	}
	return unnamed === 1
		? "1 more player is online, but the game does not report the name."
		: `${unnamed} more players are online, but the game does not report their names.`;
}

/** Score and time connected come from A2S (Source and generic games). */
export function showsA2sColumns(gameId: GameId): boolean {
	const { family } = GAMES[gameId];
	return family === "source" || family === "generic";
}

/** Actions offered by the "add by name" form (Minecraft only). */
export function nameFormActions(gameId: GameId): PlayerAction[] {
	const { family } = GAMES[gameId];
	if (family !== "minecraft-java" && family !== "minecraft-bedrock") {
		return [];
	}
	const allowed: PlayerAction[] = ["whitelist_add", "op", "ban", "pardon"];
	return allowed.filter((action) => PLAYER_ACTIONS[gameId].includes(action));
}

const MC_AVATAR_BASE = "https://mc-heads.net/avatar";

/** Avatar URL for Minecraft Java players (by UUID when known); null otherwise. */
export function avatarUrl(
	gameId: GameId,
	player: Pick<Player, "name" | "uuid">
): string | null {
	if (GAMES[gameId].family !== "minecraft-java") {
		return null;
	}
	const id = player.uuid ?? player.name;
	return `${MC_AVATAR_BASE}/${encodeURIComponent(id)}/24`;
}

/** Build the API input for an action on an online player. */
export function actionInput(
	gameId: GameId,
	action: PlayerAction,
	player: Pick<Player, "name" | "steamId" | "userId">,
	reason?: string
): PlayerActionInput {
	const trimmed = reason?.trim() || undefined;
	if (GAMES[gameId].family === "source") {
		return {
			action,
			name: player.name,
			reason: trimmed,
			steamId: player.steamId ?? undefined,
			userId: player.userId ?? undefined,
		};
	}
	return { action, name: player.name, reason: trimmed };
}

const STEAM_ID = /^(STEAM_[0-5]:[01]:\d{1,10}|\[U:1:\d{1,10}\])$/;

/**
 * The action that undoes membership of a list entry (ops → deop, whitelist
 * → remove, bans → pardon), or null when the list is read-only here.
 */
export function inverseListAction(
	gameId: GameId,
	listKey: string
): PlayerAction | null {
	switch (listKey) {
		case "ops":
			return "deop";
		case "whitelist":
		case "allowlist":
			return "whitelist_remove";
		case "banned":
			return PLAYER_ACTIONS[gameId].includes("pardon") ? "pardon" : null;
		default:
			return null;
	}
}

/** API input for the inverse action of a list entry, or null if not possible. */
export function listEntryInput(
	gameId: GameId,
	listKey: string,
	entry: { name: string; uuid: string | null }
): PlayerActionInput | null {
	const action = inverseListAction(gameId, listKey);
	if (!action) {
		return null;
	}
	if (GAMES[gameId].family === "source") {
		const steamId = [entry.uuid, entry.name].find((value): value is string =>
			Boolean(value && STEAM_ID.test(value))
		);
		return steamId ? { action, steamId } : null;
	}
	return { action, name: entry.name };
}

/** "1:05:09" style duration for A2S connected time. */
export function formatConnected(seconds: number | null): string {
	if (seconds === null || !Number.isFinite(seconds)) {
		return "—";
	}
	const total = Math.max(0, Math.floor(seconds));
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	const mm = String(m).padStart(2, "0");
	const ss = String(s).padStart(2, "0");
	return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}
