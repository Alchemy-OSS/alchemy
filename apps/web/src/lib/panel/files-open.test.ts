import { describe, expect, test } from "bun:test";
import type { FileEntry } from "@alchemy/shared/protocol";

import {
	leadsToFile,
	leadsToFolder,
	listingNote,
	pathTarget,
} from "./files-open";
import { downloadProblem, FULL_LISTING } from "./files-ops";

function entry(path: string, over: Partial<FileEntry> = {}): FileEntry {
	return {
		editable: false,
		mode: "644",
		modifiedAt: 0,
		name: path,
		path,
		size: 1,
		type: "file",
		...over,
	};
}

const LIST = [
	entry("world", { type: "directory" }),
	entry("motd.txt", { editable: true }),
	entry("map.jar"),
	entry("to-world", { linkTo: "directory", type: "symlink" }),
	entry("to-motd", { editable: true, linkTo: "file", type: "symlink" }),
	entry("to-map", { linkTo: "file", type: "symlink" }),
	entry("dead", { type: "symlink" }),
];

describe("links in the file manager", () => {
	test("open like what they lead to", () => {
		expect(LIST.filter(leadsToFolder).map((item) => item.path)).toEqual([
			"world",
			"to-world",
		]);
		expect(LIST.filter(leadsToFile).map((item) => item.path)).toEqual([
			"motd.txt",
			"map.jar",
			"to-motd",
			"to-map",
		]);
		expect(LIST.map((item) => pathTarget(LIST, item.path))).toEqual([
			"folder",
			"editor",
			"row",
			"folder",
			"editor",
			"row",
			"row",
		]);
	});

	test("download when they lead to a file", () => {
		expect(downloadProblem(LIST, "to-map")).toBeNull();
		expect(downloadProblem(LIST, "to-world")).toContain("folder");
		expect(downloadProblem(LIST, "dead")).toContain("leads nowhere");
	});
});

describe("a list the agent cut off", () => {
	const full = Array.from({ length: FULL_LISTING }, (_, index) =>
		entry(`f${index}`)
	);

	test("says so", () => {
		expect(listingNote(FULL_LISTING)).toContain("10,000");
		expect(listingNote(FULL_LISTING - 1)).toBeNull();
	});

	test("does not claim that a path outside it is missing", () => {
		expect(pathTarget(full, "zz.txt")).toBe("editor");
		expect(pathTarget(LIST, "zz.txt")).toBe("missing");
	});
});
