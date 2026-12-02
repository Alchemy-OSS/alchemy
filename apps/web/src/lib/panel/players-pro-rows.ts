import type { PlayerAction } from "@alchemy/shared/players";

import { GO_KEY, GO_TIMEOUT_MS } from "./sections";

/**
 * Players tab rows: selecting many rows, the question before a bulk action,
 * entry counts, and the single-key shortcuts.
 */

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
