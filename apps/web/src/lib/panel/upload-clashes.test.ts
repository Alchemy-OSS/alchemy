import { describe, expect, test } from "bun:test";
import type { FileEntry } from "@alchemy/shared/protocol";

import { ApiRequestError } from "@/lib/api-request";
import { EMPTY_DIR_MARKER, type PendingUpload } from "./dropped-files";
import {
	fileNameFromUrl,
	findPullClash,
	findUploadClashes,
} from "./upload-clashes";

const upload = (name: string, relativeDir = ""): PendingUpload => ({
	file: new File(["x"], name),
	relativeDir,
});

type Tree = Record<string, Record<string, FileEntry["type"]>>;

/** A server with these folders; every other folder does not exist. */
function disk(tree: Tree) {
	const listed: string[] = [];
	return {
		list: (dir: string) => {
			listed.push(dir);
			const folder = tree[dir];
			return folder
				? Promise.resolve({
						entries: Object.entries(folder).map(([name, type]) => ({
							name,
							type,
						})),
					})
				: Promise.reject(new ApiRequestError(404, "not_found", "Not found"));
		},
		listed,
	};
}

describe("findUploadClashes", () => {
	test("finds the files that are already there, also in folders", async () => {
		const { list, listed } = disk({
			plugins: { "a.jar": "file", Maps: "directory", old: "directory" },
			"plugins/Maps": { "config.yml": "file" },
		});
		const again = upload("a.jar");
		const config = upload("config.yml", "Maps");
		const clashes = await findUploadClashes(
			[
				again,
				upload("b.jar"),
				config,
				upload("new.yml", "Maps/deep/er"),
				upload("x.yml", "Shop"),
			],
			"plugins",
			list
		);
		expect(clashes).toEqual([again, config]);
		// "Shop" and "Maps/deep" are not there, so they are not asked for.
		expect(listed).toEqual(["plugins", "plugins/Maps"]);
	});

	test("a target folder that does not exist yet has no clash", async () => {
		const { list } = disk({});
		expect(await findUploadClashes([upload("a")], "new", list)).toEqual([]);
	});

	test("a folder with the same name is not replaced", async () => {
		const { list } = disk({ "": { world: "directory" } });
		expect(await findUploadClashes([upload("world")], "", list)).toEqual([]);
	});

	test("empty folders need no question", async () => {
		const { list, listed } = disk({});
		const marker = { file: EMPTY_DIR_MARKER, relativeDir: "empty" };
		expect(await findUploadClashes([marker], "", list)).toEqual([]);
		expect(listed).toEqual([]);
	});

	test("passes on a listing that failed", async () => {
		const failure = new ApiRequestError(503, "agent_offline", "Offline");
		const error = await findUploadClashes([upload("a")], "", () =>
			Promise.reject(failure)
		).catch((caught: unknown) => caught);
		expect(error).toBe(failure);
	});
});

describe("findPullClash", () => {
	const url = "https://example.com/files/My%20Map.zip?x=1";
	const { list } = disk({
		"": { "a.zip": "file", maps: "directory" },
		maps: { "My_Map.zip": "file" },
	});

	test("the name from the URL is the one the agent uses", () => {
		expect(fileNameFromUrl(url)).toBe("My_Map.zip");
		expect(fileNameFromUrl("https://example.com/")).toBe("download");
	});

	test("looks for the typed name, else the one from the URL", async () => {
		expect(await findPullClash({ dir: "", name: "a.zip", url }, list)).toBe(
			"a.zip"
		);
		expect(await findPullClash({ dir: "", name: "", url }, list)).toBeNull();
		expect(await findPullClash({ dir: "maps", name: "", url }, list)).toBe(
			"maps/My_Map.zip"
		);
	});

	test("a typed name that is a folder gets the file inside it", async () => {
		expect(await findPullClash({ dir: "", name: "maps", url }, list)).toBe(
			"maps/My_Map.zip"
		);
	});
});
