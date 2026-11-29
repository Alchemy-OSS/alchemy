import type { FileEntry } from "@alchemy/shared/protocol";

/**
 * The file list as a desktop file manager works it: a row cursor moved with
 * the keyboard, a set of selected rows, sorting, an instant filter and
 * type-ahead. Pure state; the components only render it.
 */

export type SortKey = "name" | "size" | "modifiedAt";

export interface SortState {
	direction: "asc" | "desc";
	key: SortKey;
}

export const DEFAULT_SORT: SortState = { direction: "asc", key: "name" };

/** localStorage key of the remembered sort (one choice for all servers). */
export const SORT_STORAGE_KEY = "alchemy:files:sort";

const SORT_KEYS: readonly SortKey[] = ["name", "size", "modifiedAt"];

const COLLATOR = new Intl.Collator(undefined, {
	numeric: true,
	sensitivity: "base",
});

/** Folders first, then by the chosen column; ties fall back to the name. */
export function sortEntries(
	entries: readonly FileEntry[],
	sort: SortState
): FileEntry[] {
	const factor = sort.direction === "asc" ? 1 : -1;
	return [...entries].sort((a, b) => {
		const aDir = a.type === "directory" ? 0 : 1;
		const bDir = b.type === "directory" ? 0 : 1;
		if (aDir !== bDir) {
			return aDir - bDir;
		}
		let diff = 0;
		if (sort.key === "size") {
			diff = a.size - b.size;
		} else if (sort.key === "modifiedAt") {
			diff = a.modifiedAt - b.modifiedAt;
		}
		if (diff === 0) {
			diff = COLLATOR.compare(a.name, b.name);
		}
		return diff * factor;
	});
}

/**
 * The sort after a click on a column header. Names start A to Z; size and
 * date start with the largest and newest, which is what you look for.
 */
export function nextSort(prev: SortState, key: SortKey): SortState {
	if (prev.key === key) {
		return { direction: prev.direction === "asc" ? "desc" : "asc", key };
	}
	return { direction: key === "name" ? "asc" : "desc", key };
}

/** The remembered sort, or the default when missing or damaged. */
export function parseSort(raw: string | null | undefined): SortState {
	if (!raw) {
		return DEFAULT_SORT;
	}
	try {
		const value = JSON.parse(raw) as Partial<SortState> | null;
		if (
			value &&
			SORT_KEYS.includes(value.key as SortKey) &&
			(value.direction === "asc" || value.direction === "desc")
		) {
			return { direction: value.direction, key: value.key as SortKey };
		}
	} catch {
		// Fall through to the default.
	}
	return DEFAULT_SORT;
}

/** Entries of the open folder whose name contains `text` (any case). */
export function filterEntries<T extends { name: string }>(
	entries: readonly T[],
	text: string
): T[] {
	const needle = text.trim().toLowerCase();
	if (!needle) {
		return [...entries];
	}
	return entries.filter((entry) => entry.name.toLowerCase().includes(needle));
}

export interface ListSelection {
	/** Where a Shift range starts. */
	anchor: string | null;
	/** The row the keyboard is on. */
	cursor: string | null;
	selected: ReadonlySet<string>;
}

export const EMPTY_SELECTION: ListSelection = {
	anchor: null,
	cursor: null,
	selected: new Set<string>(),
};

/** Paths from `a` to `b` in list order, both included. */
export function rangeBetween(
	order: readonly string[],
	a: string,
	b: string
): string[] {
	const from = order.indexOf(a);
	const to = order.indexOf(b);
	if (from === -1 || to === -1) {
		return to === -1 ? [] : [b];
	}
	return order.slice(Math.min(from, to), Math.max(from, to) + 1);
}

export type CursorMove =
	| "up"
	| "down"
	| "first"
	| "last"
	| "pageUp"
	| "pageDown";

/** Rows a Page Up or Page Down moves. */
export const PAGE_ROWS = 12;

function movedIndex(current: number, move: CursorMove, length: number): number {
	switch (move) {
		case "up":
			// From nowhere, Up lands on the last row and Down on the first.
			return current === -1 ? length - 1 : current - 1;
		case "down":
			return current + 1;
		case "first":
			return 0;
		case "last":
			return length - 1;
		case "pageUp":
			return current === -1 ? 0 : current - PAGE_ROWS;
		default:
			return current === -1 ? 0 : current + PAGE_ROWS;
	}
}

/**
 * Move the row cursor. With `extend` (Shift) the rows from the anchor to the
 * new cursor become the selection; without it the selection is untouched.
 */
export function moveCursor(
	state: ListSelection,
	order: readonly string[],
	move: CursorMove,
	extend = false
): ListSelection {
	if (order.length === 0) {
		return state;
	}
	const current = state.cursor === null ? -1 : order.indexOf(state.cursor);
	const index = Math.min(
		order.length - 1,
		Math.max(0, movedIndex(current, move, order.length))
	);
	const cursor = order[index] ?? null;
	if (cursor === null) {
		return state;
	}
	if (!extend) {
		return { anchor: cursor, cursor, selected: state.selected };
	}
	const anchor =
		state.anchor !== null && order.includes(state.anchor)
			? state.anchor
			: (state.cursor ?? cursor);
	return {
		anchor,
		cursor,
		selected: new Set(rangeBetween(order, anchor, cursor)),
	};
}

/** Put the cursor on a row without changing the selection (a plain click). */
export function setCursor(state: ListSelection, path: string): ListSelection {
	return { anchor: path, cursor: path, selected: state.selected };
}

/** Select or deselect one row (Space, Ctrl + click or its checkbox). */
export function toggleSelected(
	state: ListSelection,
	path: string,
	checked?: boolean
): ListSelection {
	const selected = new Set(state.selected);
	const next = checked ?? !selected.has(path);
	if (next) {
		selected.add(path);
	} else {
		selected.delete(path);
	}
	return { anchor: path, cursor: path, selected };
}

/** Shift + click: add the rows from the anchor to `path` to the selection. */
export function selectRangeTo(
	state: ListSelection,
	order: readonly string[],
	path: string
): ListSelection {
	const anchor =
		state.anchor !== null && order.includes(state.anchor)
			? state.anchor
			: (state.cursor ?? path);
	const selected = new Set(state.selected);
	for (const item of rangeBetween(order, anchor, path)) {
		selected.add(item);
	}
	return { anchor, cursor: path, selected };
}

export function selectAll(
	state: ListSelection,
	order: readonly string[]
): ListSelection {
	return { ...state, selected: new Set(order) };
}

export function clearSelected(state: ListSelection): ListSelection {
	return state.selected.size === 0
		? state
		: { ...state, selected: new Set<string>() };
}

/**
 * Keep the state valid after the list changed (refresh, delete, filter).
 * Rows that are gone leave the selection; a cursor whose row is gone moves
 * to the row that took its place, so Delete, Delete, Delete works.
 */
export function reconcileSelection(
	state: ListSelection,
	previousOrder: readonly string[],
	order: readonly string[]
): ListSelection {
	const present = new Set(order);
	let { anchor, cursor, selected } = state;
	if ([...selected].some((path) => !present.has(path))) {
		selected = new Set([...selected].filter((path) => present.has(path)));
	}
	if (cursor !== null && !present.has(cursor)) {
		const index = previousOrder.indexOf(cursor);
		cursor =
			index === -1 || order.length === 0
				? null
				: (order[Math.min(index, order.length - 1)] ?? null);
		anchor = cursor;
	}
	if (anchor !== null && !present.has(anchor)) {
		anchor = cursor;
	}
	if (
		selected === state.selected &&
		cursor === state.cursor &&
		anchor === state.anchor
	) {
		return state;
	}
	return { anchor, cursor, selected };
}

/**
 * What a key or a menu acts on: the selected rows in list order, or the
 * cursor row when nothing is selected.
 */
export function actionTargets(
	state: ListSelection,
	order: readonly string[]
): string[] {
	if (state.selected.size > 0) {
		return order.filter((path) => state.selected.has(path));
	}
	return state.cursor !== null && order.includes(state.cursor)
		? [state.cursor]
		: [];
}

export interface SelectionSummary {
	/** Bytes of the selected files; folder sizes are not known. */
	bytes: number;
	count: number;
	files: number;
	folders: number;
}

export function selectionSummary(
	entries: readonly FileEntry[],
	selected: ReadonlySet<string>
): SelectionSummary {
	const summary: SelectionSummary = {
		bytes: 0,
		count: 0,
		files: 0,
		folders: 0,
	};
	for (const entry of entries) {
		if (!selected.has(entry.path)) {
			continue;
		}
		summary.count += 1;
		if (entry.type === "directory") {
			summary.folders += 1;
		} else {
			summary.files += 1;
			summary.bytes += entry.size;
		}
	}
	return summary;
}

/** "3 selected · 1.2 MB", with a plus when folders hide part of the size. */
export function selectionLabel(
	summary: SelectionSummary,
	formatBytes: (bytes: number) => string
): string {
	const count = `${summary.count} selected`;
	if (summary.files === 0) {
		return count;
	}
	const size = formatBytes(summary.bytes);
	return summary.folders > 0
		? `${count} · ${size} plus folders`
		: `${count} · ${size}`;
}

/** How long a pause starts a new type-ahead word. */
export const TYPE_AHEAD_RESET_MS = 800;

export interface TypeAheadState {
	at: number;
	text: string;
}

export const EMPTY_TYPE_AHEAD: TypeAheadState = { at: 0, text: "" };

/** The typed word after one more character. */
export function typeAheadNext(
	prev: TypeAheadState,
	char: string,
	now: number
): TypeAheadState {
	const fresh = now - prev.at > TYPE_AHEAD_RESET_MS;
	return { at: now, text: fresh ? char : prev.text + char };
}

function repeatedChar(text: string): string | null {
	const [first = ""] = text;
	return text.length > 1 && [...text].every((char) => char === first)
		? first
		: null;
}

/**
 * Index of the row a typed word jumps to, or -1. One letter (or the same
 * letter again and again) walks through the names that start with it;
 * a longer word stays on the current row while it still matches.
 */
export function typeAheadIndex(
	names: readonly string[],
	text: string,
	current: number
): number {
	const typed = text.toLowerCase();
	if (!typed || names.length === 0) {
		return -1;
	}
	const cycle = typed.length === 1 ? typed : repeatedChar(typed);
	const needle = cycle ?? typed;
	const start = cycle === null ? Math.max(0, current) : current + 1;
	for (let step = 0; step < names.length; step += 1) {
		const index = (start + step) % names.length;
		if (names[index]?.toLowerCase().startsWith(needle)) {
			return index;
		}
	}
	return -1;
}

export type FileListCommand =
	| { type: "move"; move: CursorMove; extend: boolean }
	| { type: "open" }
	| { type: "parent" }
	| { type: "toggle" }
	| { type: "select-all" }
	| { type: "delete" }
	| { type: "rename" }
	| { type: "copy" }
	| { type: "cut" }
	| { type: "paste" }
	| { type: "escape" }
	| { type: "filter" }
	| { type: "go-to-path" }
	| { type: "type"; char: string };

export interface KeyLike {
	altKey: boolean;
	ctrlKey: boolean;
	key: string;
	metaKey: boolean;
	shiftKey: boolean;
}

const MOVE_KEYS: Record<string, CursorMove> = {
	ArrowDown: "down",
	ArrowUp: "up",
	End: "last",
	Home: "first",
	PageDown: "pageDown",
	PageUp: "pageUp",
};

const MODIFIED_COMMANDS: Record<string, FileListCommand> = {
	a: { type: "select-all" },
	c: { type: "copy" },
	f: { type: "filter" },
	v: { type: "paste" },
	x: { type: "cut" },
};

const PLAIN_COMMANDS: Record<string, FileListCommand> = {
	" ": { type: "toggle" },
	Backspace: { type: "parent" },
	Delete: { type: "delete" },
	Enter: { type: "open" },
	Escape: { type: "escape" },
	F2: { type: "rename" },
};

/**
 * Keys the panel uses everywhere, which type-ahead must leave alone: "g"
 * starts "go to a section", "?" opens the shortcut list, "/" the console.
 */
const RESERVED_FIRST_CHARS = new Set(["g", "?", "/"]);

function modifiedCommand(event: KeyLike): FileListCommand | null {
	const key = event.key.toLowerCase();
	if (event.altKey) {
		return null;
	}
	if (event.shiftKey) {
		return key === "g" ? { type: "go-to-path" } : null;
	}
	if (key === "backspace") {
		// Cmd + Backspace deletes on a Mac.
		return event.metaKey ? { type: "delete" } : null;
	}
	return MODIFIED_COMMANDS[key] ?? null;
}

/**
 * What a key press means in the file list, or null when the list leaves it
 * to the browser. `typing` says a type-ahead word is in progress, so that
 * its next letter is never taken for a shortcut.
 */
export function fileListCommand(
	event: KeyLike,
	typing = false
): FileListCommand | null {
	if (event.ctrlKey || event.metaKey) {
		return modifiedCommand(event);
	}
	if (event.altKey) {
		return event.key === "ArrowUp" ? { type: "parent" } : null;
	}
	const move = MOVE_KEYS[event.key];
	if (move) {
		return { extend: event.shiftKey, move, type: "move" };
	}
	if (typing && event.key === " ") {
		// A space inside a typed name ("my world") belongs to the word.
		return { char: " ", type: "type" };
	}
	const plain = PLAIN_COMMANDS[event.key];
	if (plain) {
		return event.shiftKey && event.key !== "Enter" ? null : plain;
	}
	if (event.key.length !== 1) {
		return null;
	}
	if (!typing && RESERVED_FIRST_CHARS.has(event.key.toLowerCase())) {
		return null;
	}
	return { char: event.key, type: "type" };
}
