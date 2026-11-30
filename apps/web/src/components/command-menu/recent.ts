/**
 * The last servers and actions picked in the command menu, newest first.
 * Kept in this browser's local storage only, never sent to the API.
 */

export const RECENT_STORAGE_KEY = "alchemy.command-menu.recent";
export const RECENT_LIMIT = 5;
/** Longest id we accept back from storage (ids are short, this only guards bad data). */
const MAX_ID_LENGTH = 200;

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "setItem">;

/** Parse the stored value; anything malformed reads as an empty list. */
export function parseRecent(raw: string | null | undefined): string[] {
	if (!raw) {
		return [];
	}
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return [];
	}
	if (!Array.isArray(value)) {
		return [];
	}
	const ids: string[] = [];
	for (const item of value) {
		if (
			typeof item === "string" &&
			item.length > 0 &&
			item.length <= MAX_ID_LENGTH &&
			!ids.includes(item)
		) {
			ids.push(item);
		}
		if (ids.length === RECENT_LIMIT) {
			break;
		}
	}
	return ids;
}

/** Put `id` first, drop an older copy of it and keep at most {@link RECENT_LIMIT}. */
export function pushRecent(list: readonly string[], id: string): string[] {
	return [id, ...list.filter((item) => item !== id)].slice(0, RECENT_LIMIT);
}

function browserStorage(): Storage | null {
	try {
		return typeof window === "undefined" ? null : window.localStorage;
	} catch {
		// Storage can throw when it is blocked (private mode, site settings).
		return null;
	}
}

export function loadRecent(
	storage: ReadableStorage | null = browserStorage()
): string[] {
	if (!storage) {
		return [];
	}
	try {
		return parseRecent(storage.getItem(RECENT_STORAGE_KEY));
	} catch {
		return [];
	}
}

export function saveRecent(
	ids: readonly string[],
	storage: WritableStorage | null = browserStorage()
): void {
	if (!storage) {
		return;
	}
	try {
		storage.setItem(
			RECENT_STORAGE_KEY,
			JSON.stringify(ids.slice(0, RECENT_LIMIT))
		);
	} catch {
		// Full or blocked storage: the recent list is a convenience only.
	}
}
