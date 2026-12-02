import { describe, expect, test } from "bun:test";

import {
	EMPTY_TYPE_AHEAD,
	fileListCommand,
	type KeyLike,
	TYPE_AHEAD_RESET_MS,
	typeAheadIndex,
	typeAheadNext,
} from "./files-list";

function key(name: string, mods: Partial<KeyLike> = {}): KeyLike {
	return {
		altKey: false,
		ctrlKey: false,
		key: name,
		metaKey: false,
		shiftKey: false,
		...mods,
	};
}

describe("type-ahead", () => {
	const list = [
		"banned-ips.json",
		"bukkit.yml",
		"logs",
		"plugins",
		"paper.yml",
	];
	test("builds a word and starts again after a pause", () => {
		let state = typeAheadNext(EMPTY_TYPE_AHEAD, "p", 1000);
		state = typeAheadNext(state, "a", 1200);
		expect(state.text).toBe("pa");
		state = typeAheadNext(state, "l", 1200 + TYPE_AHEAD_RESET_MS + 1);
		expect(state.text).toBe("l");
	});
	test("a word jumps to the first name that starts with it", () => {
		expect(typeAheadIndex(list, "pa", -1)).toBe(4);
		expect(typeAheadIndex(list, "LOG", 0)).toBe(2);
	});
	test("a longer word stays on the current row while it still matches", () => {
		expect(typeAheadIndex(list, "bu", 1)).toBe(1);
	});
	test("one letter, also repeated, walks through its names and wraps", () => {
		expect(typeAheadIndex(list, "p", -1)).toBe(3);
		expect(typeAheadIndex(list, "p", 3)).toBe(4);
		expect(typeAheadIndex(list, "pp", 4)).toBe(3);
		expect(typeAheadIndex(list, "b", 1)).toBe(0);
	});
	test("returns -1 when nothing matches", () => {
		expect(typeAheadIndex(list, "z", 0)).toBe(-1);
		expect(typeAheadIndex(list, "", 0)).toBe(-1);
		expect(typeAheadIndex([], "a", -1)).toBe(-1);
	});
});

describe("fileListCommand", () => {
	test("arrows, Home, End and paging move; Shift extends", () => {
		expect(fileListCommand(key("ArrowDown"))).toEqual({
			extend: false,
			move: "down",
			type: "move",
		});
		expect(fileListCommand(key("End", { shiftKey: true }))).toEqual({
			extend: true,
			move: "last",
			type: "move",
		});
		expect(fileListCommand(key("PageUp"))).toEqual({
			extend: false,
			move: "pageUp",
			type: "move",
		});
	});
	test("the plain keys of a file manager", () => {
		expect(fileListCommand(key("Enter"))?.type).toBe("open");
		expect(fileListCommand(key("Backspace"))?.type).toBe("parent");
		expect(fileListCommand(key(" "))?.type).toBe("toggle");
		expect(fileListCommand(key("Delete"))?.type).toBe("delete");
		expect(fileListCommand(key("F2"))?.type).toBe("rename");
		expect(fileListCommand(key("Escape"))?.type).toBe("escape");
		expect(fileListCommand(key("ArrowUp", { altKey: true }))?.type).toBe(
			"parent"
		);
	});
	test("Ctrl or Cmd with a letter", () => {
		expect(fileListCommand(key("a", { ctrlKey: true }))?.type).toBe(
			"select-all"
		);
		expect(fileListCommand(key("C", { metaKey: true }))?.type).toBe("copy");
		expect(fileListCommand(key("x", { ctrlKey: true }))?.type).toBe("cut");
		expect(fileListCommand(key("v", { ctrlKey: true }))?.type).toBe("paste");
		expect(fileListCommand(key("f", { ctrlKey: true }))?.type).toBe("filter");
		expect(
			fileListCommand(key("G", { ctrlKey: true, shiftKey: true }))?.type
		).toBe("go-to-path");
		expect(fileListCommand(key("Backspace", { metaKey: true }))?.type).toBe(
			"delete"
		);
	});
	test("leaves the browser's own shortcuts alone", () => {
		expect(fileListCommand(key("r", { ctrlKey: true }))).toBe(null);
		expect(fileListCommand(key("k", { ctrlKey: true }))).toBe(null);
		expect(fileListCommand(key("c", { ctrlKey: true, shiftKey: true }))).toBe(
			null
		);
		expect(fileListCommand(key("c", { altKey: true, ctrlKey: true }))).toBe(
			null
		);
		expect(fileListCommand(key("Backspace", { ctrlKey: true }))).toBe(null);
		expect(fileListCommand(key("ArrowLeft", { altKey: true }))).toBe(null);
		expect(fileListCommand(key("Tab"))).toBe(null);
		expect(fileListCommand(key("Delete", { shiftKey: true }))).toBe(null);
	});
	test("letters start a typed name, but not the panel-wide keys", () => {
		expect(fileListCommand(key("s"))).toEqual({ char: "s", type: "type" });
		expect(fileListCommand(key("S", { shiftKey: true }))).toEqual({
			char: "S",
			type: "type",
		});
		expect(fileListCommand(key("g"))).toBe(null);
		expect(fileListCommand(key("G", { shiftKey: true }))).toBe(null);
		expect(fileListCommand(key("?", { shiftKey: true }))).toBe(null);
		expect(fileListCommand(key("/"))).toBe(null);
	});
	test("inside a typed name every character belongs to the name", () => {
		expect(fileListCommand(key("g"), true)).toEqual({
			char: "g",
			type: "type",
		});
		expect(fileListCommand(key(" "), true)).toEqual({
			char: " ",
			type: "type",
		});
		expect(fileListCommand(key("Enter"), true)?.type).toBe("open");
	});
});
