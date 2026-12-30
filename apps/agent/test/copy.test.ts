import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	lstat,
	mkdir,
	readdir,
	readFile,
	readlink,
	symlink,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { AgentError } from "../src/errors";
import { FileManager, type FileManagerOptions } from "../src/fs";
import { runFsOps } from "../src/owned";
import { tempDir } from "./helpers";

let root = "";
let cleanup: () => Promise<void> = async () => undefined;

beforeEach(async () => {
	const t = await tempDir();
	({ cleanup } = t);
	root = join(t.dir, "data");
	await mkdir(join(root, "world"), { recursive: true });
	await writeFile(join(root, "world/level.dat"), "0123456789");
	await writeFile(join(root, "world/region.mca"), "0123456789");
	await symlink("level.dat", join(root, "world/link"));
});
afterEach(async () => {
	await cleanup();
});

const manager = (options: FileManagerOptions = {}) =>
	new FileManager(root, () => null, options);
const codeOf = (run: Promise<unknown>) =>
	run.then(
		() => null,
		(error: { code?: string }) => error.code
	);

describe("copying files", () => {
	test("a copy that does not fit is refused before anything is written", async () => {
		// 20 bytes to copy, 90% of 22 free.
		const files = manager({ freeBytes: () => Promise.resolve(22) });
		expect(await codeOf(files.copy("world", "saves/world"))).toBe("disk_full");
		expect(await readdir(root)).toEqual(["world"]);
		const roomy = manager({ freeBytes: () => Promise.resolve(23) });
		expect(await roomy.copy("world", "saves/world")).toEqual({ ok: true });
	});

	test("a nearly full disk refuses copies like uploads", async () => {
		const files = manager({
			disk: {
				assertNotFull: () =>
					Promise.reject(new AgentError("disk_full", "Disk is full")),
			},
		});
		expect(await codeOf(files.copy("world", "copy"))).toBe("disk_full");
		expect(await readdir(root)).toEqual(["world"]);
	});

	test("files, folders and links arrive whole, without temp entries", async () => {
		const files = manager();
		await files.copy("world", "copy");
		await files.copy("world/level.dat", "level.dat");
		expect((await readdir(root)).sort()).toEqual([
			"copy",
			"level.dat",
			"world",
		]);
		expect((await readdir(join(root, "copy"))).sort()).toEqual([
			"level.dat",
			"link",
			"region.mca",
		]);
		expect(await readlink(join(root, "copy/link"))).toBe("level.dat");
		expect((await lstat(join(root, "level.dat"))).nlink).toBe(1);
	});

	test("a copy that fails leaves nothing behind and replaces nothing", async () => {
		await writeFile(join(root, "taken"), "kept");
		const temp = join(root, ".alchemy-tmp-test");
		const file = join(root, "world/level.dat");
		const world = join(root, "world");
		expect(
			await codeOf(
				runFsOps(null, [
					{ from: file, op: "copy", temp, to: join(root, "taken") },
				])
			)
		).toBe("EEXIST");
		expect(
			await codeOf(
				runFsOps(null, [
					{ from: world, op: "copy", temp, to: join(root, "missing/dir") },
				])
			)
		).toBe("ENOENT");
		expect(await readFile(join(root, "taken"), "utf8")).toBe("kept");
		expect((await readdir(root)).sort()).toEqual(["taken", "world"]);
	});
});
