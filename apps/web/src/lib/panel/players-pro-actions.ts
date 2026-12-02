import type { PlayerListsResponse } from "@alchemy/shared/api";
import type { PlayerAction, PlayerActionInput } from "@alchemy/shared/players";

import { type ListRole, listRole, type PlayerListEntry } from "./players-pro";

/**
 * Players tab actions: undo, showing the lists as they will read after an
 * action, rate limit waits, and the words for batch toasts and buttons.
 */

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
