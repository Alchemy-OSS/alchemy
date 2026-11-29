"use client";

import { type RefObject, useEffect, useRef, useState } from "react";

import {
	EMPTY_SELECTION,
	EMPTY_TYPE_AHEAD,
	type FileListCommand,
	fileListCommand,
	type ListSelection,
	reconcileSelection,
	TYPE_AHEAD_RESET_MS,
	typeAheadNext,
} from "@/lib/panel/files-list";
import { GO_KEY, GO_TIMEOUT_MS, isTypingTarget } from "@/lib/panel/sections";

import { ROW_PATH_ATTR } from "./file-table";

/** The latest value of something, for callbacks that must stay stable. */
export function useLatest<T>(value: T): RefObject<T> {
	const ref = useRef(value);
	useEffect(() => {
		ref.current = value;
	});
	return ref;
}

/**
 * The cursor and the selected rows of the open folder. They follow the list:
 * rows that go away leave the selection and the cursor moves to the row that
 * took their place. `ready` is false while the folder is still loading.
 */
export function useListSelection(
	dir: string,
	order: readonly string[],
	ready: boolean,
	initialCursor: string | null
) {
	const [selection, setSelection] = useState<ListSelection>(() =>
		initialCursor === null
			? EMPTY_SELECTION
			: { ...EMPTY_SELECTION, anchor: initialCursor, cursor: initialCursor }
	);
	const previous = useRef<{ dir: string; order: readonly string[] }>({
		dir,
		order: [],
	});
	useEffect(() => {
		if (!ready) {
			return;
		}
		const before = previous.current.dir === dir ? previous.current.order : [];
		previous.current = { dir, order };
		setSelection((prev) => reconcileSelection(prev, before, order));
	}, [dir, order, ready]);
	return [selection, setSelection] as const;
}

function rowElement(container: HTMLElement, path: string): HTMLElement | null {
	for (const row of container.querySelectorAll<HTMLElement>(
		`[${ROW_PATH_ATTR}]`
	)) {
		if (row.getAttribute(ROW_PATH_ATTR) === path) {
			return row;
		}
	}
	return null;
}

/**
 * Focus the row of `path` and scroll it into view, clear of the column
 * names that stay stuck to the top. Returns false when the row is not there.
 */
export function revealRow(container: HTMLElement | null, path: string) {
	const row = container ? rowElement(container, path) : null;
	if (!(container && row)) {
		return false;
	}
	row.focus({ preventScroll: true });
	const head = container.querySelector("thead");
	const top = head ? head.getBoundingClientRect().bottom : 0;
	const rect = row.getBoundingClientRect();
	// Instant: the page scrolls smoothly, which lags behind a held arrow key.
	if (rect.top < top) {
		window.scrollBy({ behavior: "instant", top: rect.top - top });
	} else if (rect.bottom > window.innerHeight) {
		window.scrollBy({
			behavior: "instant",
			top: rect.bottom - window.innerHeight + 8,
		});
	}
	return true;
}

const ROW_CONTROLS = "button, a, input, [role=checkbox]";

function isPlainKey(event: KeyboardEvent, key: string): boolean {
	return (
		event.key.toLowerCase() === key &&
		!(event.ctrlKey || event.metaKey || event.altKey)
	);
}

/** Where a key was pressed: in the list, nowhere on the page, or elsewhere. */
function keyScope(
	container: HTMLElement | null,
	target: HTMLElement | null
): "list" | "page" | null {
	if (!(container && target) || isTypingTarget(target)) {
		return null;
	}
	if (container.contains(target)) {
		return "list";
	}
	return target === document.body || target === document.documentElement
		? "page"
		: null;
}

/** Keys that mean something else where they were pressed. */
function belongsElsewhere(
	command: FileListCommand,
	event: KeyboardEvent,
	onControl: boolean
): boolean {
	if (event.repeat && command.type !== "move" && command.type !== "type") {
		return true;
	}
	// Enter and Space on a button or checkbox of a row press that control.
	if (onControl && (command.type === "open" || command.type === "toggle")) {
		return true;
	}
	// Ctrl + C with text marked on the page copies that text.
	return (
		(command.type === "copy" || command.type === "cut") &&
		Boolean(window.getSelection()?.toString())
	);
}

/**
 * Keyboard control of the file list, as in a desktop file manager. Keys count
 * while the focus is in the list or nowhere on the page; fields, dialogs and
 * menus keep their own keys. `onCommand` returns whether it took the key.
 */
export function useFileListKeys(
	containerRef: RefObject<HTMLElement | null>,
	enabled: boolean,
	onCommand: (command: FileListCommand, typed: string) => boolean
) {
	const handler = useLatest(onCommand);
	useEffect(() => {
		if (!enabled) {
			return;
		}
		let typed = EMPTY_TYPE_AHEAD;
		// "g" starts "go to a section"; its second key is not ours either.
		let goArmedAt = 0;
		// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one key map for the file list, kept in one place to read it top to bottom
		const onKey = (event: KeyboardEvent) => {
			const target = event.target as HTMLElement | null;
			const scope = event.isComposing
				? null
				: keyScope(containerRef.current, target);
			if (scope === null) {
				return;
			}
			const now = Date.now();
			const typing = typed.text !== "" && now - typed.at <= TYPE_AHEAD_RESET_MS;
			const command = fileListCommand(event, typing);
			const armed = goArmedAt !== 0 && now - goArmedAt < GO_TIMEOUT_MS;
			goArmedAt = command === null && isPlainKey(event, GO_KEY) ? now : 0;
			if (command === null || (command.type === "type" && armed)) {
				return;
			}
			const onControl =
				scope === "list" && Boolean(target?.closest(ROW_CONTROLS));
			if (belongsElsewhere(command, event, onControl)) {
				return;
			}
			typed =
				command.type === "type"
					? typeAheadNext(typed, command.char, now)
					: EMPTY_TYPE_AHEAD;
			if (handler.current(command, typed.text)) {
				event.preventDefault();
				// Keeps the letters of a typed name from the page-wide shortcuts.
				event.stopPropagation();
			}
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, [containerRef, enabled, handler]);
}
