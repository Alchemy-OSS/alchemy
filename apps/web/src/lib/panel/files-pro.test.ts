import { describe, expect, test } from "bun:test";

import type { FileEntry } from "@alchemy/shared/protocol";

import {
	actionTargets,
	clearSelected,
	DEFAULT_SORT,
	EMPTY_SELECTION,
	filterEntries,
	type ListSelection,
	moveCursor,
	nextSort,
	PAGE_ROWS,
	parseSort,
	rangeBetween,
	reconcileSelection,
	selectAll,
	selectionLabel,
	selectionSummary,
	selectRangeTo,
	setCursor,
	sortEntries,
	toggleSelected,
} from "./files-list";

function entry(
	name: string,
	over: Partial<FileEntry> = {},
	dir = ""
): FileEntry {
	return {
		editable: true,
		mode: "644",
		modifiedAt: 0,
		name,
		path: dir ? `${dir}/${name}` : name,
		size: 0,
		type: "file",
		...over,
	};
}

function at(cursor: string | null, selected: string[] = []): ListSelection {
	return { anchor: cursor, cursor, selected: new Set(selected) };
}

const ORDER = ["a", "b", "c", "d", "e"];
const names = (entries: FileEntry[]) => entries.map((item) => item.name);
const bytes = (n: number) => `${n} B`;

describe("sortEntries", () => {
	const list = [
		entry("b.txt", { modifiedAt: 30, size: 5 }),
		entry("world", { type: "directory" }),
		entry("a10.txt", { modifiedAt: 10, size: 50 }),
		entry("a2.txt", { modifiedAt: 20, size: 50 }),
		entry("Config", { type: "directory" }),
	];
	test("puts folders first and sorts names the way people read them", () => {
		expect(names(sortEntries(list, DEFAULT_SORT))).toEqual([
			"Config",
			"world",
			"a2.txt",
			"a10.txt",
			"b.txt",
		]);
	});
	test("keeps folders first when the order is reversed", () => {
		expect(
			names(sortEntries(list, { direction: "desc", key: "name" }))
		).toEqual(["world", "Config", "b.txt", "a10.txt", "a2.txt"]);
	});
	test("sorts by size and breaks ties by name", () => {
		expect(
			names(sortEntries(list, { direction: "desc", key: "size" })).slice(2)
		).toEqual(["a10.txt", "a2.txt", "b.txt"]);
	});
	test("sorts by date", () => {
		expect(
			names(sortEntries(list, { direction: "desc", key: "modifiedAt" })).slice(
				2
			)
		).toEqual(["b.txt", "a2.txt", "a10.txt"]);
	});
	test("does not change the list it was given", () => {
		const before = names(list);
		sortEntries(list, DEFAULT_SORT);
		expect(names(list)).toEqual(before);
	});
});

describe("nextSort and parseSort", () => {
	test("a second click on the same column turns the order around", () => {
		expect(nextSort(DEFAULT_SORT, "name")).toEqual({
			direction: "desc",
			key: "name",
		});
	});
	test("size and date start with the largest and newest", () => {
		expect(nextSort(DEFAULT_SORT, "size").direction).toBe("desc");
		expect(nextSort(DEFAULT_SORT, "modifiedAt").direction).toBe("desc");
		expect(nextSort({ direction: "desc", key: "size" }, "name")).toEqual(
			DEFAULT_SORT
		);
	});
	test("reads back what was stored", () => {
		const sort = { direction: "desc", key: "size" } as const;
		expect(parseSort(JSON.stringify(sort))).toEqual(sort);
	});
	test("falls back to the default on anything else", () => {
		for (const raw of [
			null,
			undefined,
			"",
			"{",
			"null",
			'{"key":"owner","direction":"asc"}',
			'{"key":"name","direction":"up"}',
		]) {
			expect(parseSort(raw)).toEqual(DEFAULT_SORT);
		}
	});
});

describe("filterEntries", () => {
	const list = [entry("server.properties"), entry("Ops.json"), entry("logs")];
	test("matches part of a name in any case", () => {
		expect(names(filterEntries(list, " OPS "))).toEqual(["Ops.json"]);
		expect(names(filterEntries(list, "s"))).toEqual([
			"server.properties",
			"Ops.json",
			"logs",
		]);
	});
	test("returns a copy of everything for an empty filter", () => {
		const all = filterEntries(list, "  ");
		expect(all).toEqual(list);
		expect(all).not.toBe(list);
	});
});

describe("moving the cursor", () => {
	test("starts at the first row going down and the last going up", () => {
		expect(moveCursor(EMPTY_SELECTION, ORDER, "down").cursor).toBe("a");
		expect(moveCursor(EMPTY_SELECTION, ORDER, "up").cursor).toBe("e");
	});
	test("stops at both ends", () => {
		expect(moveCursor(at("a"), ORDER, "up").cursor).toBe("a");
		expect(moveCursor(at("e"), ORDER, "down").cursor).toBe("e");
		expect(moveCursor(at("c"), ORDER, "first").cursor).toBe("a");
		expect(moveCursor(at("c"), ORDER, "last").cursor).toBe("e");
	});
	test("moves a page at a time", () => {
		const long = Array.from({ length: 40 }, (_, index) => `f${index}`);
		expect(moveCursor(at("f0"), long, "pageDown").cursor).toBe(`f${PAGE_ROWS}`);
		expect(moveCursor(at("f39"), long, "pageUp").cursor).toBe(
			`f${39 - PAGE_ROWS}`
		);
		expect(moveCursor(at("f3"), long, "pageUp").cursor).toBe("f0");
	});
	test("leaves the selection alone without Shift", () => {
		const next = moveCursor(at("a", ["d"]), ORDER, "down");
		expect(next.cursor).toBe("b");
		expect([...next.selected]).toEqual(["d"]);
	});
	test("with Shift selects from the anchor, and shrinks again", () => {
		let state = moveCursor(at("b"), ORDER, "down", true);
		state = moveCursor(state, ORDER, "down", true);
		expect([...state.selected]).toEqual(["b", "c", "d"]);
		expect(state.anchor).toBe("b");
		state = moveCursor(state, ORDER, "up", true);
		expect([...state.selected]).toEqual(["b", "c"]);
	});
	test("does nothing in an empty folder", () => {
		expect(moveCursor(EMPTY_SELECTION, [], "down")).toBe(EMPTY_SELECTION);
	});
});

describe("selecting rows", () => {
	test("rangeBetween runs both ways and survives a missing end", () => {
		expect(rangeBetween(ORDER, "b", "d")).toEqual(["b", "c", "d"]);
		expect(rangeBetween(ORDER, "d", "b")).toEqual(["b", "c", "d"]);
		expect(rangeBetween(ORDER, "gone", "c")).toEqual(["c"]);
		expect(rangeBetween(ORDER, "c", "gone")).toEqual([]);
	});
	test("a click moves the cursor only", () => {
		const next = setCursor(at("a", ["a"]), "c");
		expect(next.cursor).toBe("c");
		expect([...next.selected]).toEqual(["a"]);
	});
	test("toggle adds, removes and can be forced", () => {
		let state = toggleSelected(EMPTY_SELECTION, "b");
		expect([...state.selected]).toEqual(["b"]);
		expect(state.cursor).toBe("b");
		state = toggleSelected(state, "b");
		expect(state.selected.size).toBe(0);
		state = toggleSelected(state, "c", true);
		state = toggleSelected(state, "c", true);
		expect([...state.selected]).toEqual(["c"]);
	});
	test("Shift + click adds the rows from the anchor", () => {
		const state = selectRangeTo(at("b", ["e"]), ORDER, "d");
		expect([...state.selected].sort()).toEqual(["b", "c", "d", "e"]);
		expect(state.cursor).toBe("d");
		expect(state.anchor).toBe("b");
	});
	test("Shift + click with no anchor selects just that row", () => {
		expect([...selectRangeTo(EMPTY_SELECTION, ORDER, "c").selected]).toEqual([
			"c",
		]);
	});
	test("select all and clear", () => {
		const all = selectAll(at("b"), ORDER);
		expect(all.selected.size).toBe(ORDER.length);
		expect(all.cursor).toBe("b");
		expect(clearSelected(all).selected.size).toBe(0);
		expect(clearSelected(EMPTY_SELECTION)).toBe(EMPTY_SELECTION);
	});
	test("keys act on the selection, or on the cursor row without one", () => {
		expect(actionTargets(at("a", ["d", "b"]), ORDER)).toEqual(["b", "d"]);
		expect(actionTargets(at("c"), ORDER)).toEqual(["c"]);
		expect(actionTargets(at("gone"), ORDER)).toEqual([]);
		expect(actionTargets(EMPTY_SELECTION, ORDER)).toEqual([]);
	});
});

describe("reconcileSelection", () => {
	test("returns the same state when nothing it holds went away", () => {
		const state = at("b", ["c"]);
		expect(reconcileSelection(state, ORDER, [...ORDER, "f"])).toBe(state);
	});
	test("drops deleted rows and moves the cursor to the row that took the place", () => {
		const next = reconcileSelection(at("b", ["b", "d"]), ORDER, [
			"a",
			"c",
			"d",
			"e",
		]);
		expect(next.cursor).toBe("c");
		expect(next.anchor).toBe("c");
		expect([...next.selected]).toEqual(["d"]);
	});
	test("stays on the last row when the last one was deleted", () => {
		expect(reconcileSelection(at("e"), ORDER, ["a", "b"]).cursor).toBe("b");
	});
	test("clears the cursor when the folder is empty or it was never listed", () => {
		expect(reconcileSelection(at("e"), ORDER, []).cursor).toBe(null);
		expect(reconcileSelection(at("zz"), ORDER, ORDER).cursor).toBe(null);
	});
});

describe("selection summary", () => {
	const list = [
		entry("a", { size: 100 }),
		entry("b", { size: 50 }),
		entry("world", { size: 4096, type: "directory" }),
	];
	test("counts files and folders and adds up file sizes only", () => {
		expect(selectionSummary(list, new Set(["a", "world", "gone"]))).toEqual({
			bytes: 100,
			count: 2,
			files: 1,
			folders: 1,
		});
	});
	test("labels files, folders and a mix", () => {
		expect(
			selectionLabel(selectionSummary(list, new Set(["a", "b"])), bytes)
		).toBe("2 selected · 150 B");
		expect(
			selectionLabel(selectionSummary(list, new Set(["world"])), bytes)
		).toBe("1 selected");
		expect(
			selectionLabel(selectionSummary(list, new Set(["a", "world"])), bytes)
		).toBe("2 selected · 100 B plus folders");
	});
});
