/**
 * Command history of the console: kept per server in localStorage, newest
 * last, without repeats. Pure helpers; the component does the storage calls.
 */

/** Commands remembered per server. */
export const CONSOLE_HISTORY_LIMIT = 200;

export function consoleHistoryKey(serverId: string): string {
	return `alchemy:console-history:${serverId}`;
}

/** Read a stored history; anything unexpected gives an empty one. */
export function parseConsoleHistory(
	raw: string | null,
	limit: number = CONSOLE_HISTORY_LIMIT
): string[] {
	if (!raw) {
		return [];
	}
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) {
			return [];
		}
		return parsed
			.filter((value): value is string => typeof value === "string")
			.slice(-limit);
	} catch {
		return [];
	}
}

/**
 * Add a sent command as the newest entry. An earlier copy of the same
 * command is dropped, so the history holds each command once.
 */
export function pushConsoleHistory(
	history: readonly string[],
	command: string,
	limit: number = CONSOLE_HISTORY_LIMIT
): string[] {
	const trimmed = command.trim();
	if (!trimmed) {
		return [...history];
	}
	const next = history.filter((entry) => entry !== trimmed);
	next.push(trimmed);
	return next.slice(-limit);
}

/**
 * History entries that contain `term`, newest first (the order Ctrl+R walks
 * them). An empty term gives the whole history.
 */
export function searchConsoleHistory(
	history: readonly string[],
	term: string,
	limit = 50
): string[] {
	const needle = term.trim().toLowerCase();
	const result: string[] = [];
	for (let index = history.length - 1; index >= 0; index -= 1) {
		const entry = history[index];
		if (entry?.toLowerCase().includes(needle)) {
			result.push(entry);
			if (result.length >= limit) {
				break;
			}
		}
	}
	return result;
}

export interface HistoryCursor {
	/** What was typed before browsing started; Down past the newest restores it. */
	draft: string;
	/** Index into the history, or null while not browsing. */
	index: number | null;
}

export const NO_HISTORY_CURSOR: HistoryCursor = { draft: "", index: null };

/**
 * One Up or Down press in the command box. Returns the new cursor and the
 * text to show, or null when the key does nothing (so it keeps its default).
 */
export function stepConsoleHistory(
	history: readonly string[],
	cursor: HistoryCursor,
	direction: "older" | "newer",
	input: string
): { cursor: HistoryCursor; value: string } | null {
	if (direction === "older") {
		if (history.length === 0) {
			return null;
		}
		const index =
			cursor.index === null
				? history.length - 1
				: Math.max(0, cursor.index - 1);
		return {
			cursor: {
				draft: cursor.index === null ? input : cursor.draft,
				index,
			},
			value: history[index] ?? "",
		};
	}
	if (cursor.index === null) {
		return null;
	}
	const index = cursor.index + 1;
	if (index >= history.length) {
		return { cursor: NO_HISTORY_CURSOR, value: cursor.draft };
	}
	return {
		cursor: { draft: cursor.draft, index },
		value: history[index] ?? "",
	};
}
