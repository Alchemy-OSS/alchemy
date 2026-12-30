import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { HOUR_MS } from "@alchemy/shared/time";
import { FileManager } from "../src/fs";
import { UploadManager } from "../src/uploads";
import { tempDir } from "./helpers";

let base = "";
let root = "";
let cleanup: () => Promise<void> = async () => undefined;
let uploads: UploadManager;

beforeEach(async () => {
	const t = await tempDir();
	({ cleanup } = t);
	base = t.dir;
	root = join(base, "data");
	await mkdir(root);
	uploads = new UploadManager(new FileManager(root, () => null));
});
afterEach(async () => {
	await uploads.close();
	await cleanup();
});

describe("leftovers of work that was cut off", () => {
	test("temp files and folders go after a day, everything else stays", async () => {
		const leftovers = [
			join(root, "plugins/map.jar.alchemy-tmp-AAAA"),
			join(root, ".alchemy-extract-BBBB"),
			join(root, ".alchemy-import-CCCC"),
		];
		const kept = [join(root, "plugins/map.jar"), join(root, "world")];
		const outside = join(base, "outside");
		await mkdir(join(root, "plugins"));
		await mkdir(join(root, ".alchemy-extract-BBBB/world"), { recursive: true });
		await mkdir(join(root, ".alchemy-import-CCCC"));
		await mkdir(join(root, "world"));
		await mkdir(outside);
		await writeFile(leftovers[0] as string, "half a download");
		await writeFile(join(root, ".alchemy-extract-BBBB/world/level.dat"), "x");
		await writeFile(join(root, "plugins/map.jar"), "x");
		await writeFile(join(outside, "x.alchemy-tmp-DDDD"), "x");
		await symlink(outside, join(root, "link"));

		// Work that may still run keeps its files.
		expect(await uploads.sweepStaleTemps(Date.now() + 23 * HOUR_MS)).toBe(0);
		expect(leftovers.map((path) => existsSync(path))).toEqual([
			true,
			true,
			true,
		]);

		// The change time cannot be set back, so the clock goes ahead.
		expect(await uploads.sweepStaleTemps(Date.now() + 25 * HOUR_MS)).toBe(3);
		expect(leftovers.map((path) => existsSync(path))).toEqual([
			false,
			false,
			false,
		]);
		expect(kept.every((path) => existsSync(path))).toBe(true);
		expect(existsSync(join(outside, "x.alchemy-tmp-DDDD"))).toBe(true);
	});
});
