import { describe, expect, test } from "bun:test";

import {
	bulkQuestion,
	createPlayerKeys,
	entryCountLabel,
	pruneSelection,
	selectionState,
	toggleSelected,
} from "./players-pro-rows";

describe("selection", () => {
	test("toggle adds and removes without changing the input", () => {
		const start = new Set(["a"]);
		expect([...toggleSelected(start, "b")]).toEqual(["a", "b"]);
		expect([...toggleSelected(start, "a")]).toEqual([]);
		expect([...start]).toEqual(["a"]);
	});

	test("rows that left the screen leave the selection", () => {
		expect([
			...pruneSelection(new Set(["a", "b", "c"]), ["b", "c", "d"]),
		]).toEqual(["b", "c"]);
	});

	test("all, some or none of the visible rows", () => {
		expect(selectionState(new Set(), ["a", "b"])).toBe("none");
		expect(selectionState(new Set(["a"]), ["a", "b"])).toBe("some");
		expect(selectionState(new Set(["a", "b", "z"]), ["a", "b"])).toBe("all");
		expect(selectionState(new Set(["a"]), [])).toBe("none");
	});
});

describe("copy", () => {
	test("the question before a bulk action names the count", () => {
		expect(bulkQuestion("pardon", 3).title).toBe("Unban 3 players?");
		expect(bulkQuestion("deop", 1).title).toBe(
			"Remove operator from 1 player?"
		);
		expect(bulkQuestion("whitelist_remove", 2).title).toBe(
			"Remove 2 players from the whitelist?"
		);
		expect(bulkQuestion("kick", 4).title).toBe("Kick 4 players?");
		expect(bulkQuestion("ban", 4).body).toContain("unbanned");
	});

	test("the entry count shows the matches while a search is on", () => {
		expect(entryCountLabel(12, 12)).toBe("12 entries");
		expect(entryCountLabel(1, 1)).toBe("1 entry");
		expect(entryCountLabel(3, 12)).toBe("3 of 12 entries");
		expect(entryCountLabel(0, 0)).toBe("0 entries");
	});
});

describe("page keys", () => {
	const press = (key: string, extra: object = {}) => ({
		altKey: false,
		ctrlKey: false,
		key,
		metaKey: false,
		...extra,
	});

	test("a plain letter comes back in lower case", () => {
		const keys = createPlayerKeys(() => 1000);
		expect(keys(press("F"), false)).toBe("f");
		expect(keys(press("Escape"), false)).toBe("escape");
	});

	test("typing, modifiers and held keys are left alone", () => {
		const keys = createPlayerKeys(() => 1000);
		expect(keys(press("f"), true)).toBeNull();
		expect(keys(press("f", { ctrlKey: true }), false)).toBeNull();
		expect(keys(press("f", { metaKey: true }), false)).toBeNull();
		expect(keys(press("f", { altKey: true }), false)).toBeNull();
		expect(keys(press("f", { repeat: true }), false)).toBeNull();
	});

	test("the letter after G belongs to the panel's navigation", () => {
		let time = 1000;
		const keys = createPlayerKeys(() => time);
		expect(keys(press("g"), false)).toBeNull();
		time += 300;
		expect(keys(press("f"), false)).toBeNull();
		time += 300;
		expect(keys(press("f"), false)).toBe("f");
	});

	test("G wears off after a moment", () => {
		let time = 1000;
		const keys = createPlayerKeys(() => time);
		expect(keys(press("g"), false)).toBeNull();
		time += 5000;
		expect(keys(press("m"), false)).toBe("m");
	});
});
