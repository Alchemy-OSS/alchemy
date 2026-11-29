"use client";

import { useCallback, useEffect, useState } from "react";

import {
	DEFAULT_SORT,
	nextSort,
	parseSort,
	SORT_STORAGE_KEY,
	type SortKey,
	type SortState,
} from "@/lib/panel/files-list";
import {
	addRecentFile,
	dropRecentFiles,
	parseRecentFiles,
	recentFilesKey,
	renameRecentFiles,
} from "@/lib/panel/files-ops";

function readStorage(key: string): string | null {
	try {
		return window.localStorage.getItem(key);
	} catch {
		return null;
	}
}

function writeStorage(key: string, value: string) {
	try {
		window.localStorage.setItem(key, value);
	} catch {
		// Private mode or a full disk: the choice lasts for this visit only.
	}
}

/** The sort of the file list, remembered in this browser. */
export function useStoredSort(): [SortState, (key: SortKey) => void] {
	const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
	// Read after mount: the server render has no localStorage.
	useEffect(() => {
		setSort(parseSort(readStorage(SORT_STORAGE_KEY)));
	}, []);
	const onSort = useCallback((key: SortKey) => {
		setSort((prev) => {
			const next = nextSort(prev, key);
			writeStorage(SORT_STORAGE_KEY, JSON.stringify(next));
			return next;
		});
	}, []);
	return [sort, onSort];
}

export interface RecentFiles {
	add: (path: string) => void;
	drop: (paths: readonly string[]) => void;
	paths: string[];
	rename: (from: string, to: string) => void;
}

/** Recently opened files of one server, newest first, kept in this browser. */
export function useRecentFiles(serverId: string): RecentFiles {
	const key = recentFilesKey(serverId);
	const [paths, setPaths] = useState<string[]>([]);
	useEffect(() => {
		setPaths(parseRecentFiles(readStorage(key)));
	}, [key]);
	const update = useCallback(
		(change: (prev: string[]) => string[]) => {
			// Start from storage, not state: another tab may have opened files.
			const next = change(parseRecentFiles(readStorage(key)));
			writeStorage(key, JSON.stringify(next));
			setPaths(next);
		},
		[key]
	);
	const add = useCallback(
		(path: string) => update((prev) => addRecentFile(prev, path)),
		[update]
	);
	const drop = useCallback(
		(removed: readonly string[]) =>
			update((prev) => dropRecentFiles(prev, removed)),
		[update]
	);
	const rename = useCallback(
		(from: string, to: string) =>
			update((prev) => renameRecentFiles(prev, from, to)),
		[update]
	);
	return { add, drop, paths, rename };
}
