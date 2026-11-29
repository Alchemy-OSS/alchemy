import { describe, expect, test } from "bun:test";

import type { FileEntry } from "@alchemy/shared/protocol";

import {
	actionTargets,
	clearSelected,
	DEFAULT_SORT,
	EMPTY_SELECTION,
	EMPTY_TYPE_AHEAD,
	fileListCommand,
	filterEntries,
	type KeyLike,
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
	TYPE_AHEAD_RESET_MS,
	toggleSelected,
	typeAheadIndex,
	typeAheadNext,
} from "./files-list";
import {
	addRecentFile,
	childToward,
	clipboardLabel,
	dropRecentFiles,
	isWithin,
	parsePathInput,
	parseRecentFiles,
	planTransfer,
	quickAccessFiles,
	RECENT_FILES_MAX,
	recentFilesKey,
	renameRecentFiles,
	restartAfterSave,
	topLevelPaths,
	transferDoneLabel,
	visibleRecentFiles,
} from "./files-ops";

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

describe("planTransfer", () => {
	test("moves each item into the folder under its own name", () => {
		expect(planTransfer(["a.txt", "mods/b.jar"], "plugins", "move")).toEqual({
			items: [
				{ from: "a.txt", to: "plugins/a.txt" },
				{ from: "mods/b.jar", to: "plugins/b.jar" },
			],
			ok: true,
		});
	});
	test("takes a typed destination with slashes and moves to the root", () => {
		expect(planTransfer(["mods/b.jar"], "/", "move")).toEqual({
			items: [{ from: "mods/b.jar", to: "b.jar" }],
			ok: true,
		});
	});
	test("a folder takes along what lies inside it", () => {
		const plan = planTransfer(["world", "world/level.dat"], "old", "move");
		expect(plan).toEqual({
			items: [{ from: "world", to: "old/world" }],
			ok: true,
		});
	});
	test("refuses to put a folder into itself", () => {
		expect(planTransfer(["world"], "world/region", "move")).toEqual({
			error: "Can't move a folder into itself",
			ok: false,
		});
		expect(planTransfer(["world"], "world", "copy")).toEqual({
			error: "Can't copy a folder into itself",
			ok: false,
		});
	});
	test("a folder with a longer name is not inside the shorter one", () => {
		expect(planTransfer(["world"], "world_nether", "move").ok).toBe(true);
	});
	test("refuses a move that changes nothing", () => {
		expect(planTransfer(["mods/a.jar", "mods/b.jar"], "mods", "move")).toEqual({
			error: "Already in this folder",
			ok: false,
		});
		expect(planTransfer([], "mods", "move").ok).toBe(false);
	});
	test("a move skips the items that are already there", () => {
		expect(planTransfer(["mods/a.jar", "b.jar"], "mods", "move")).toEqual({
			items: [{ from: "b.jar", to: "mods/b.jar" }],
			ok: true,
		});
	});
	test("a copy into the same folder gets a new name", () => {
		expect(planTransfer(["mods/a.jar"], "mods", "copy")).toEqual({
			items: [{ from: "mods/a.jar", to: "mods/copy of a.jar" }],
			ok: true,
		});
	});
});

describe("transfer helpers", () => {
	test("isWithin and topLevelPaths", () => {
		expect(isWithin("a/b", "a")).toBe(true);
		expect(isWithin("a", "a")).toBe(true);
		expect(isWithin("ab", "a")).toBe(false);
		expect(topLevelPaths(["a/b", "/a/", "c", "c", ""])).toEqual(["a", "c"]);
	});
	test("labels", () => {
		expect(transferDoneLabel("move", 1, "plugins")).toBe(
			"Moved 1 item to /plugins"
		);
		expect(transferDoneLabel("copy", 3, "")).toBe("Copied 3 items to /");
		expect(clipboardLabel({ mode: "move", paths: ["a", "b"] })).toBe(
			"2 items cut"
		);
		expect(clipboardLabel({ mode: "copy", paths: ["cfg/server.cfg"] })).toBe(
			"server.cfg copied"
		);
	});
	test("parsePathInput takes slashes, backslashes, quotes and dots", () => {
		expect(parsePathInput(" /plugins/Essentials/ ")).toBe("plugins/Essentials");
		expect(parsePathInput("plugins\\Essentials\\config.yml")).toBe(
			"plugins/Essentials/config.yml"
		);
		expect(parsePathInput('"/world/region"')).toBe("world/region");
		expect(parsePathInput("/a/../b/./c")).toBe("b/c");
		expect(parsePathInput("/")).toBe("");
	});
	test("childToward finds the folder you came out of", () => {
		expect(childToward("", "plugins/Essentials")).toBe("plugins");
		expect(childToward("plugins", "plugins/Essentials/data")).toBe(
			"plugins/Essentials"
		);
		expect(childToward("plugins", "plugins")).toBe(null);
		expect(childToward("plugins", "plugins2/x")).toBe(null);
		expect(childToward("world", "logs")).toBe(null);
		expect(childToward("", "")).toBe(null);
	});
});

describe("quick access and recent files", () => {
	const java = {
		configFiles: [
			{ label: "server.properties", path: "server.properties" },
			{ label: "Operators", path: "/ops.json" },
		],
		id: "minecraft-java",
	};
	test("lists the game's config files, then the extras, once each", () => {
		const quick = quickAccessFiles(java);
		expect(quick.map((file) => file.path)).toEqual([
			"server.properties",
			"ops.json",
			"banned-players.json",
			"logs/latest.log",
		]);
		expect(
			quickAccessFiles({
				configFiles: [{ label: "Log", path: "logs/latest.log" }],
				id: "minecraft-java",
			}).filter((file) => file.path === "logs/latest.log")
		).toHaveLength(1);
		expect(quickAccessFiles({ configFiles: [], id: "tf2" })).toEqual([]);
	});
	test("keeps recent files per server", () => {
		expect(recentFilesKey("abc")).not.toBe(recentFilesKey("abd"));
	});
	test("reads the stored list and survives damage", () => {
		expect(parseRecentFiles('["/a.yml","a.yml",5,"b.yml",""]')).toEqual([
			"a.yml",
			"b.yml",
		]);
		expect(parseRecentFiles("{}")).toEqual([]);
		expect(parseRecentFiles("[")).toEqual([]);
		expect(parseRecentFiles(null)).toEqual([]);
		const many = JSON.stringify(
			Array.from({ length: 20 }, (_, index) => `f${index}`)
		);
		expect(parseRecentFiles(many)).toHaveLength(RECENT_FILES_MAX);
	});
	test("puts the newest first, without repeats, up to the limit", () => {
		expect(addRecentFile(["a", "b"], "/b")).toEqual(["b", "a"]);
		expect(addRecentFile(["a"], "")).toEqual(["a"]);
		const full = Array.from({ length: RECENT_FILES_MAX }, (_, i) => `f${i}`);
		const next = addRecentFile(full, "new");
		expect(next).toHaveLength(RECENT_FILES_MAX);
		expect(next[0]).toBe("new");
		expect(next).not.toContain(`f${RECENT_FILES_MAX - 1}`);
	});
	test("forgets deleted files and files in deleted folders", () => {
		expect(
			dropRecentFiles(
				["a.yml", "plugins/x/c.yml", "plugins2/d.yml"],
				["/plugins", "a.yml"]
			)
		).toEqual(["plugins2/d.yml"]);
	});
	test("follows a rename or a move, of the file or a folder above it", () => {
		expect(
			renameRecentFiles(["a.yml", "plugins/x/c.yml"], "a.yml", "b.yml")
		).toEqual(["b.yml", "plugins/x/c.yml"]);
		expect(
			renameRecentFiles(["plugins/x/c.yml", "plugins2/d.yml"], "plugins", "old")
		).toEqual(["old/x/c.yml", "plugins2/d.yml"]);
	});
	test("shows recent files that quick access does not list already", () => {
		const quick = quickAccessFiles(java);
		expect(
			visibleRecentFiles(["ops.json", "a", "b", "c", "d", "e", "f"], quick)
		).toEqual(["a", "b", "c", "d", "e"]);
		expect(visibleRecentFiles(["a", "b"], quick, 1)).toEqual(["a"]);
	});
});

describe("restartAfterSave", () => {
	test("config files need a restart", () => {
		expect(restartAfterSave("server.properties")).toBe(true);
		expect(restartAfterSave("plugins/Essentials/config.yml")).toBe(true);
		expect(
			restartAfterSave("tf/cfg/motd.txt", [{ path: "/tf/cfg/motd.txt" }])
		).toBe(true);
	});
	test("logs, crash reports and plain text do not", () => {
		expect(restartAfterSave("logs/latest.log")).toBe(false);
		expect(restartAfterSave("logs/debug.json")).toBe(false);
		expect(restartAfterSave("world/crash-reports/crash.yml")).toBe(false);
		expect(restartAfterSave("notes.txt")).toBe(false);
		expect(restartAfterSave("README")).toBe(false);
	});
});
