import type { PlayerListsResponse } from "@alchemy/shared/api";
import type { GameId } from "@alchemy/shared/games";
import {
	PLAYER_ACTIONS,
	type Player,
	type PlayerAction,
	type PlayerActionInput,
} from "@alchemy/shared/players";

import { isSourceGame as sourceGame } from "./game-helpers";

/**
 * Players tab, expert pass: pasting many names at once, search and sort,
 * who is already an operator or on the whitelist, messages, and keeping the
 * lists on screen in step with an action before the game has rewritten its
 * files.
 */

export type PlayerList = PlayerListsResponse["lists"][number];
export type PlayerListEntry = PlayerList["entries"][number];

/** Same rules the API applies before it builds a console command. */
const JAVA_NAME = /^[A-Za-z0-9_.-]{1,32}$/;
const BEDROCK_NAME = /^[A-Za-z0-9_ .-]{1,32}$/;
const STEAM_ID = /^(STEAM_[0-5]:[01]:\d{1,10}|\[U:1:\d{1,10}\])$/;

const SPLIT_ANY = /[\s,;]+/;
/** Bedrock gamertags may hold spaces, so only lines and commas separate them. */
const SPLIT_LINES = /[\n\r,;]+/;
const SPACE_RUN = /\s+/g;
const CONTROL_CHARS = /\p{Cc}/gu;

/** Source engine servers (TF2, CS2, Garry's Mod, Left 4 Dead 2): SteamIDs. */
export function isSourceGame(gameId: GameId): boolean {
	return sourceGame(gameId);
}

/** What a player is called in the add field for this game. */
export function playerTargetNoun(gameId: GameId): string {
	return isSourceGame(gameId) ? "SteamID" : "name";
}

/** Whether `value` can be the target of a list action on this game. */
export function isValidPlayerTarget(gameId: GameId, value: string): boolean {
	if (isSourceGame(gameId)) {
		return STEAM_ID.test(value);
	}
	if (gameId === "minecraft-bedrock") {
		return BEDROCK_NAME.test(value) && value.trim() === value;
	}
	return JAVA_NAME.test(value);
}

export interface ParsedNames {
	/** Entries that are not a valid name (or SteamID) for this game. */
	invalid: string[];
	/** Valid entries, first spelling kept, repeats dropped. */
	valid: string[];
}

/**
 * Split pasted text into player names: one per line, or separated by commas
 * or (outside Bedrock) spaces. Repeats are dropped without regard to case.
 */
export function parsePlayerNames(text: string, gameId: GameId): ParsedNames {
	const parts = text
		.split(gameId === "minecraft-bedrock" ? SPLIT_LINES : SPLIT_ANY)
		.map((part) => part.replace(SPACE_RUN, " ").trim())
		.filter(Boolean);
	const seen = new Set<string>();
	const valid: string[] = [];
	const invalid: string[] = [];
	for (const part of parts) {
		const key = part.toLowerCase();
		if (seen.has(key)) {
			continue;
		}
		seen.add(key);
		if (isValidPlayerTarget(gameId, part)) {
			valid.push(part);
		} else {
			invalid.push(part);
		}
	}
	return { invalid, valid };
}

/** The action that adds someone to a list, or null when the list is read only. */
export function listAddAction(
	gameId: GameId,
	listKey: string
): PlayerAction | null {
	let action: PlayerAction | null = null;
	if (listKey === "ops") {
		action = "op";
	} else if (listKey === "whitelist" || listKey === "allowlist") {
		action = "whitelist_add";
	} else if (listKey === "banned") {
		action = "ban";
	}
	return action && PLAYER_ACTIONS[gameId].includes(action) ? action : null;
}

/** API input for an action on a typed name (or SteamID on Source games). */
export function targetInput(
	gameId: GameId,
	action: PlayerAction,
	target: string,
	reason?: string
): PlayerActionInput {
	const trimmed = reason?.trim() || undefined;
	if (isSourceGame(gameId)) {
		return { action, steamId: target };
	}
	return action === "ban" || action === "kick"
		? { action, name: target, reason: trimmed }
		: { action, name: target };
}

/** Who an action input is about, for messages. */
export function inputTarget(input: PlayerActionInput): string {
	return input.name ?? input.steamId ?? String(input.userId ?? "");
}

function matches(query: string, values: (string | null | undefined)[]) {
	return values.some((value) => value?.toLowerCase().includes(query));
}

export function filterPlayers<
	T extends Pick<Player, "name" | "steamId" | "uuid">,
>(players: readonly T[], query: string): T[] {
	const needle = query.trim().toLowerCase();
	if (!needle) {
		return [...players];
	}
	return players.filter((player) =>
		matches(needle, [player.name, player.uuid, player.steamId])
	);
}

export function filterListEntries(
	entries: readonly PlayerListEntry[],
	query: string
): PlayerListEntry[] {
	const needle = query.trim().toLowerCase();
	if (!needle) {
		return [...entries];
	}
	return entries.filter((entry) =>
		matches(needle, [entry.name, entry.uuid, entry.detail])
	);
}

export type PlayerSortKey = "name" | "ping" | "score" | "time";
export interface PlayerSort {
	descending: boolean;
	key: PlayerSortKey;
}

function sortValue(player: Player, key: PlayerSortKey): number | null {
	if (key === "ping") {
		return player.pingMs;
	}
	if (key === "score") {
		return player.score;
	}
	return player.durationSeconds;
}

/** Sorted copy. Players without a value for the column always come last. */
export function sortPlayers(
	players: readonly Player[],
	sort: PlayerSort
): Player[] {
	const flip = sort.descending ? -1 : 1;
	return [...players].sort((a, b) => {
		if (sort.key === "name") {
			return flip * a.name.localeCompare(b.name, "en", { sensitivity: "base" });
		}
		const left = sortValue(a, sort.key);
		const right = sortValue(b, sort.key);
		if (left === null || right === null) {
			if (left === right) {
				return a.name.localeCompare(b.name);
			}
			return left === null ? 1 : -1;
		}
		return flip * (left - right) || a.name.localeCompare(b.name);
	});
}

/** Click a column: first click sorts by it, the next one flips the order. */
export function nextPlayerSort(
	current: PlayerSort,
	key: PlayerSortKey
): PlayerSort {
	if (current.key === key) {
		return { descending: !current.descending, key };
	}
	// Numbers read best from the top: highest score, longest time first.
	return { descending: key === "score" || key === "time", key };
}

export type ListRole = "ops" | "whitelist" | "banned";

/** Which of the three roles a list file stands for, if any. */
export function listRole(listKey: string): ListRole | null {
	if (listKey === "ops") {
		return "ops";
	}
	if (listKey === "whitelist" || listKey === "allowlist") {
		return "whitelist";
	}
	return listKey === "banned" ? "banned" : null;
}

export interface Membership {
	banned: ReadonlySet<string>;
	/** Roles the game keeps a readable list for. */
	known: ReadonlySet<ListRole>;
	ops: ReadonlySet<string>;
	whitelist: ReadonlySet<string>;
}

/** Lower-case names per role, to mark online players and pick the right action. */
export function membershipOf(lists: readonly PlayerList[]): Membership {
	const sets: Record<ListRole, Set<string>> = {
		banned: new Set(),
		ops: new Set(),
		whitelist: new Set(),
	};
	const known = new Set<ListRole>();
	for (const list of lists) {
		const role = listRole(list.key);
		if (!role) {
			continue;
		}
		known.add(role);
		for (const entry of list.entries) {
			sets[role].add(entry.name.toLowerCase());
			if (entry.uuid) {
				sets[role].add(entry.uuid.toLowerCase());
			}
		}
	}
	return { ...sets, known };
}

function inRole(
	membership: Membership,
	role: ListRole,
	player: Pick<Player, "name" | "steamId" | "uuid">
): boolean {
	const set = membership[role];
	return [player.name, player.uuid, player.steamId].some(
		(value) => value && set.has(value.toLowerCase())
	);
}

export function isOperator(
	membership: Membership,
	player: Pick<Player, "name" | "steamId" | "uuid">
): boolean {
	return inRole(membership, "ops", player);
}

export function isWhitelisted(
	membership: Membership,
	player: Pick<Player, "name" | "steamId" | "uuid">
): boolean {
	return inRole(membership, "whitelist", player);
}

/**
 * Actions for an online player's row, in button order. When the game keeps a
 * readable list, only the action that makes sense is offered (operator or
 * remove operator, never both).
 */
export function onlineRowActions(
	gameId: GameId,
	membership: Membership,
	player: Pick<Player, "name" | "steamId" | "uuid">
): PlayerAction[] {
	const op = isOperator(membership, player);
	const listed = isWhitelisted(membership, player);
	return PLAYER_ACTIONS[gameId].filter((action) => {
		switch (action) {
			case "pardon":
				return false;
			case "op":
				return !(membership.known.has("ops") && op);
			case "deop":
				return !membership.known.has("ops") || op;
			case "whitelist_add":
				return !(membership.known.has("whitelist") && listed);
			case "whitelist_remove":
				return !membership.known.has("whitelist") || listed;
			default:
				return true;
		}
	});
}

export const MESSAGE_MAX_CHARS = 200;

function cleanMessage(text: string): string {
	return text
		.replace(CONTROL_CHARS, " ")
		.replace(SPACE_RUN, " ")
		.trim()
		.slice(0, MESSAGE_MAX_CHARS);
}

/** Whether the game can whisper to one player from the console. */
export function supportsPrivateMessage(gameId: GameId): boolean {
	return gameId === "minecraft-java" || gameId === "minecraft-bedrock";
}

/**
 * Console command that sends `text` to one player, or null when the game has
 * none or the name is not safe to put in a command.
 */
export function messageCommand(
	gameId: GameId,
	name: string,
	text: string
): string | null {
	const message = cleanMessage(text);
	if (!(message && supportsPrivateMessage(gameId))) {
		return null;
	}
	if (!isValidPlayerTarget(gameId, name)) {
		return null;
	}
	return gameId === "minecraft-bedrock"
		? `tell "${name}" ${message}`
		: `tell ${name} ${message}`;
}

/** Console command that says `text` to everyone, or null when it is empty. */
export function broadcastCommand(text: string): string | null {
	const message = cleanMessage(text);
	return message ? `say ${message}` : null;
}

export interface Capacity {
	/** 0 to 1. */
	fraction: number;
	full: boolean;
	label: string;
}

export function capacityOf(online: number, max: number): Capacity {
	const safeMax = Math.max(0, max);
	const fraction = safeMax > 0 ? Math.min(1, Math.max(0, online / safeMax)) : 0;
	return {
		fraction,
		full: safeMax > 0 && online >= safeMax,
		label: safeMax > 0 ? `${online} / ${safeMax}` : String(online),
	};
}
