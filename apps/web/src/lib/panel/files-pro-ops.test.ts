import { describe, expect, test } from "bun:test";

import {
	addRecentFile,
	childToward,
	clipboardLabel,
	downloadProblem,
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

describe("downloadProblem", () => {
	const entries = [
		{ path: "logs/latest.log", type: "file" as const },
		{ path: "logs/old", type: "directory" as const },
		{ path: "logs/link", type: "symlink" as const },
	];
	test("only a regular file that is still there can be downloaded", () => {
		expect(downloadProblem(entries, "logs/latest.log")).toBeNull();
		expect(downloadProblem(entries, "logs/old")).toContain("folder");
		expect(downloadProblem(entries, "logs/link")).toContain("link");
		expect(downloadProblem(entries, "logs/gone.log")).toBe(
			"It is no longer there"
		);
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
