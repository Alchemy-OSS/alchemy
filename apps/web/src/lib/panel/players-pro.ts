import type { PlayerListsResponse } from "@alchemy/shared/api";
import type { GameId } from "@alchemy/shared/games";
import {
	PLAYER_ACTIONS,
	type Player,
	type PlayerAction,
	type PlayerActionInput,
} from "@alchemy/shared/players";

import { isSourceGame as sourceGame } from "./game-helpers";
import { GO_KEY, GO_TIMEOUT_MS } from "./sections";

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

/** The action that takes an action back, when there is one. */
export function undoAction(action: PlayerAction): PlayerAction | null {
	switch (action) {
		case "op":
			return "deop";
		case "deop":
			return "op";
		case "whitelist_add":
			return "whitelist_remove";
		case "whitelist_remove":
			return "whitelist_add";
		default:
			return null;
	}
}

/** The input that takes `input` back, or null when it cannot be undone. */
export function undoInput(input: PlayerActionInput): PlayerActionInput | null {
	const action = undoAction(input.action);
	return action && input.name ? { action, name: input.name } : null;
}

const ROLE_OF_ACTION: Partial<
	Record<PlayerAction, { add: boolean; role: ListRole }>
> = {
	ban: { add: true, role: "banned" },
	deop: { add: false, role: "ops" },
	op: { add: true, role: "ops" },
	pardon: { add: false, role: "banned" },
	whitelist_add: { add: true, role: "whitelist" },
	whitelist_remove: { add: false, role: "whitelist" },
};

function sameTarget(entry: PlayerListEntry, target: string): boolean {
	const key = target.toLowerCase();
	return entry.name.toLowerCase() === key || entry.uuid?.toLowerCase() === key;
}

/**
 * The lists as they will read once the game has applied `input`. Shown right
 * away, because the game rewrites its list files a moment after the command.
 */
export function applyActionToLists(
	response: PlayerListsResponse,
	input: PlayerActionInput
): PlayerListsResponse {
	const change = ROLE_OF_ACTION[input.action];
	const target = input.name ?? input.steamId;
	if (!(change && target)) {
		return response;
	}
	return {
		lists: response.lists.map((list) => {
			if (listRole(list.key) !== change.role) {
				return list;
			}
			const without = list.entries.filter(
				(entry) => !sameTarget(entry, target)
			);
			if (!change.add) {
				return without.length === list.entries.length
					? list
					: { ...list, entries: without };
			}
			if (without.length !== list.entries.length) {
				return list;
			}
			const detail =
				input.action === "ban" ? input.reason?.trim() || null : null;
			return {
				...list,
				entries: [...list.entries, { detail, name: target, uuid: null }],
			};
		}),
	};
}

/** Seconds the API asked us to wait after "too many requests", if it did. */
export function retryAfterSeconds(details: unknown): number | null {
	if (!details || typeof details !== "object") {
		return null;
	}
	const value = (details as { retryAfterSeconds?: unknown }).retryAfterSeconds;
	return typeof value === "number" && Number.isFinite(value) && value > 0
		? Math.min(value, 30)
		: null;
}

/** One line for the toast after a batch: "Added 4 to the whitelist. 1 failed: Bob". */
export function batchSummary(
	done: string,
	succeeded: number,
	failed: readonly string[]
): string {
	const head = `${done} ${succeeded} player${succeeded === 1 ? "" : "s"}`;
	if (failed.length === 0) {
		return head;
	}
	const names = failed.slice(0, 3).join(", ");
	const more = failed.length > 3 ? ` and ${failed.length - 3} more` : "";
	return `${head}. ${failed.length} failed: ${names}${more}`;
}

/** Past tense of an action for batch toasts and progress. */
export const PLAYER_ACTION_DONE: Record<PlayerAction, string> = {
	ban: "Banned",
	deop: "Removed operator from",
	kick: "Kicked",
	op: "Made operator:",
	pardon: "Unbanned",
	whitelist_add: "Whitelisted",
	whitelist_remove: "Removed from the whitelist:",
};

/** Short button labels for the dense row; the long ones stay in menus. */
export const PLAYER_ACTION_SHORT: Record<PlayerAction, string> = {
	ban: "Ban",
	deop: "De-op",
	kick: "Kick",
	op: "Op",
	pardon: "Unban",
	whitelist_add: "Whitelist",
	whitelist_remove: "Unlist",
};

/** Toggle one id in a selection. */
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

/** Drop selected ids that are no longer on screen. */
export function pruneSelection(
	selected: ReadonlySet<string>,
	visible: readonly string[]
): Set<string> {
	const allowed = new Set(visible);
	return new Set([...selected].filter((id) => allowed.has(id)));
}

/** "all" when every visible row is selected, "some" for a part, else "none". */
export function selectionState(
	selected: ReadonlySet<string>,
	visible: readonly string[]
): "all" | "none" | "some" {
	const count = visible.filter((id) => selected.has(id)).length;
	if (count === 0) {
		return "none";
	}
	return count === visible.length ? "all" : "some";
}

function people(count: number): string {
	return `${count} player${count === 1 ? "" : "s"}`;
}

/** Title and body of the question before a list action on many players. */
export function bulkQuestion(
	action: PlayerAction,
	count: number
): { body: string; title: string } {
	const who = people(count);
	switch (action) {
		case "pardon":
			return {
				body: "They can join again right away.",
				title: `Unban ${who}?`,
			};
		case "deop":
			return {
				body: "They lose operator commands right away.",
				title: `Remove operator from ${who}?`,
			};
		case "whitelist_remove":
			return {
				body: "They can no longer join while the whitelist is on.",
				title: `Remove ${who} from the whitelist?`,
			};
		case "op":
			return {
				body: "Operators can run every command in the game.",
				title: `Make ${who} operator?`,
			};
		case "whitelist_add":
			return {
				body: "They can join while the whitelist is on.",
				title: `Add ${who} to the whitelist?`,
			};
		case "ban":
			return {
				body: "They are disconnected and can't rejoin until unbanned.",
				title: `Ban ${who}?`,
			};
		default:
			return {
				body: "They are disconnected and can rejoin right away.",
				title: `Kick ${who}?`,
			};
	}
}

/** "3 of 12 entries" while a search is on, else "12 entries". */
export function entryCountLabel(shown: number, total: number): string {
	const noun = total === 1 ? "entry" : "entries";
	return shown === total ? `${total} ${noun}` : `${shown} of ${total} ${noun}`;
}

export interface PlayerKeyEvent {
	altKey: boolean;
	ctrlKey: boolean;
	key: string;
	metaKey: boolean;
	repeat?: boolean;
}

/**
 * Single-key shortcuts of the Players page, next to the panel's "G then a
 * letter" navigation. Returns the lower-case key to act on, or null when the
 * press has a modifier, repeats, is typed into a field, or is part of a "G"
 * sequence.
 */
export function createPlayerKeys(
	now: () => number = Date.now
): (event: PlayerKeyEvent, typing: boolean) => string | null {
	let armedAt = 0;
	return (event, typing) => {
		if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) {
			return null;
		}
		if (typing) {
			armedAt = 0;
			return null;
		}
		const key = event.key.toLowerCase();
		if (armedAt && now() - armedAt < GO_TIMEOUT_MS) {
			armedAt = 0;
			return null;
		}
		if (key === GO_KEY) {
			armedAt = now();
			return null;
		}
		return key;
	};
}
