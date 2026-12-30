import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FileEntry } from "@alchemy/shared/protocol";
import { FileManager } from "../src/fs";
import { runFsRead } from "../src/owned";
import { tempDir } from "./helpers";

let base = "";
let root = "";
let cleanup: () => Promise<void> = async () => undefined;

beforeEach(async () => {
	const t = await tempDir();
	({ cleanup } = t);
	base = t.dir;
	root = join(base, "data");
	await mkdir(root);
});
afterEach(async () => {
	await cleanup();
});

describe("a folder with more entries than a list holds", () => {
	test("shows its folders, then the first names", async () => {
		for (const name of ["d.txt", "b.txt", "c.txt", "a.txt"]) {
			await writeFile(join(root, name), "x");
		}
		await mkdir(join(root, "zebra"));
		await mkdir(join(root, "world"));
		const entries = await runFsRead<FileEntry[]>(null, {
			hide: [],
			max: 4,
			op: "list",
			path: root,
			rel: "",
			root,
			text: { maxBytes: 1024, sniffBytes: 64 },
		});
		expect(entries.map((entry) => entry.name)).toEqual([
			"world",
			"zebra",
			"a.txt",
			"b.txt",
		]);
	});
});

describe("links", () => {
	test("say what they lead to, only inside the server's files", async () => {
		await writeFile(join(root, "motd.txt"), "hello");
		await mkdir(join(root, "world"));
		await writeFile(join(root, ".alchemy-tmp-AAAA"), "hidden");
		await writeFile(join(base, "secret.txt"), "secret");
		await symlink("motd.txt", join(root, "to-file"));
		await symlink("world", join(root, "to-folder"));
		await symlink("gone", join(root, "to-nothing"));
		await symlink("../secret.txt", join(root, "to-outside"));
		await symlink(".alchemy-tmp-AAAA", join(root, "to-hidden"));

		const files = new FileManager(root, () => null);
		const { entries } = await files.list("");
		const links = entries.filter((entry) => entry.type === "symlink");
		expect(
			links.map((entry) => [entry.name, entry.linkTo, entry.editable])
		).toEqual([
			["to-file", "file", true],
			["to-folder", "directory", false],
			["to-hidden", undefined, false],
			["to-nothing", undefined, false],
			["to-outside", undefined, false],
		]);
		// The size is that of the file a download sends.
		expect(await files.stat("to-file")).toMatchObject({
			linkTo: "file",
			size: 5,
			type: "symlink",
		});
		expect(await files.stat("motd.txt")).not.toHaveProperty("linkTo");
	});
});
