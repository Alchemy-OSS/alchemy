import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fastDlGame } from "@alchemy/shared/fastdl";
import type { FileEntry } from "@alchemy/shared/protocol";

import { parsePublicFiles } from "../src/config-public-files";
import { parseRange } from "../src/routes/fastdl-files";
import { systemBzip2 } from "../src/services/fastdl/compress";
import {
	ownDownloadUrl,
	withFastDlBlock,
	withoutFastDlBlock,
} from "../src/services/fastdl/config-block";
import { contentMatches } from "../src/services/fastdl/content";
import { type FastDlScan, scanFastDl } from "../src/services/fastdl/scan";
import { isStockMap } from "../src/services/fastdl/stock-maps";
import { RangeNotSatisfiableError } from "../src/services/public-files/types";

const bytes = (text: string) => new Uint8Array(Buffer.from(text, "latin1"));

/** A listing over `path -> size`; a path ending in "@" is a link. */
function lister(files: Record<string, number>) {
	const opened: string[] = [];
	const entry = (
		path: string,
		type: FileEntry["type"],
		size: number
	): FileEntry => ({
		editable: false,
		mode: "644",
		modifiedAt: 1000,
		name: path.slice(path.lastIndexOf("/") + 1),
		path,
		size,
		type,
	});
	const list = (folder: string) => {
		opened.push(folder);
		const found = new Map<string, FileEntry>();
		for (const [path, size] of Object.entries(files)) {
			if (!path.startsWith(`${folder}/`)) {
				continue;
			}
			const [name = "", ...rest] = path.slice(folder.length + 1).split("/");
			const child = `${folder}/${name}`;
			if (rest.length > 0) {
				found.set(name, entry(child, "directory", 0));
			} else if (name.endsWith("@")) {
				found.set(name, entry(child.slice(0, -1), "symlink", 0));
			} else {
				found.set(name, entry(child, "file", size));
			}
		}
		return Promise.resolve([...found.values()]);
	};
	return { list, opened };
}

const scanTf2 = (
	files: Record<string, number>,
	limits?: Parameters<typeof scanFastDl>[3]
): Promise<FastDlScan> => {
	const game = fastDlGame("tf2");
	if (!game) {
		throw new Error("TF2 has no FastDL folders");
	}
	return scanFastDl(lister(files).list, "tf2", game, limits);
};

const names = (scan: FastDlScan) => scan.files.map((file) => file.name);

describe("what FastDL publishes", () => {
	test("only download folders, never configs, logs, databases or plugins", async () => {
		const files = {
			"tf/addons/sourcemod/configs/databases.cfg": 1,
			"tf/addons/sourcemod/data/sqlite/clientprefs.sq3": 1,
			"tf/cfg/server.cfg": 1,
			"tf/console.log": 1,
			"tf/logs/L0101.log": 1,
			"tf/maps/cp_arena.bsp": 1,
			"tf/maps/cp_arena.nav": 1,
			"tf/maps/server.cfg": 1,
			"tf/materials/arena/wall.vmt": 1,
			"tf/materials/arena/wall.vtf": 1,
			"tf/models/arena/box.dx90.vtx": 1,
			"tf/models/arena/box.mdl": 1,
			"tf/particles/arena.pcf": 1,
			"tf/resource/tf.ttf": 1,
			"tf/scripts/items.txt": 1,
			"tf/sound/arena/horn.wav": 1,
		};
		expect(names(await scanTf2(files))).toEqual([
			"maps/cp_arena.bsp",
			"materials/arena/wall.vmt",
			"materials/arena/wall.vtf",
			"models/arena/box.dx90.vtx",
			"models/arena/box.mdl",
			"sound/arena/horn.wav",
			"particles/arena.pcf",
		]);
		const { list, opened } = lister(files);
		await scanFastDl(list, "tf2", { folder: "tf", packs: "custom" });
		expect(opened.filter((path) => path.startsWith("tf/addons"))).toEqual([]);
		expect(opened).not.toContain("tf/cfg");
	});

	test("packs are published under the name the game asks for and come first", async () => {
		const scan = await scanTf2({
			"tf/custom/my_pack/cfg/server.cfg": 1,
			"tf/custom/my_pack/maps/cp_arena.bsp": 5,
			"tf/custom/my_pack/resource/arena.ttf": 1,
			"tf/maps/cp_arena.bsp": 9,
		});
		expect(scan.files.map(({ name, path }) => [name, path])).toEqual([
			["maps/cp_arena.bsp", "tf/custom/my_pack/maps/cp_arena.bsp"],
			["resource/arena.ttf", "tf/custom/my_pack/resource/arena.ttf"],
		]);
	});

	test("the game's own maps are left out", async () => {
		expect(isStockMap("tf2", "maps/ctf_2fort.bsp")).toBe(true);
		expect(isStockMap("tf2", "maps/ctf_2fort_mine.bsp")).toBe(false);
		expect(isStockMap("css", "maps/ctf_2fort.bsp")).toBe(false);
		const scan = await scanTf2({
			"tf/maps/cp_arena.bsp": 1,
			"tf/maps/ctf_2fort.bsp": 1,
		});
		expect(names(scan)).toEqual(["maps/cp_arena.bsp"]);
		expect(scan.skipped).toEqual([]);
	});

	test("links are never followed and are reported", async () => {
		const scan = await scanTf2({
			"tf/custom/pack@": 0,
			"tf/maps/linked.bsp@": 0,
			"tf/materials@": 0,
		});
		expect(scan.files).toEqual([]);
		expect(scan.skipped.map(({ reason }) => reason)).toEqual([
			"link",
			"link",
			"link",
		]);
	});

	test("names from the server cannot lead out of a folder", async () => {
		const hostile = ["..", ".", "a/../../cfg", "a\\b.bsp", ""];
		const opened: string[] = [];
		const scan = await scanFastDl(
			(path) => {
				opened.push(path);
				return Promise.resolve(
					(path === "tf" ? ["maps"] : hostile).map((name) => ({
						editable: false,
						mode: "755",
						modifiedAt: 1,
						name,
						path: name,
						size: 1,
						type: "directory" as const,
					}))
				);
			},
			"tf2",
			{ folder: "tf", packs: "custom" }
		);
		expect(opened).toEqual(["tf", "tf/maps"]);
		expect(scan.files).toEqual([]);
	});

	test("the limits keep maps first and report the rest", async () => {
		const files = {
			"tf/maps/a.bsp": 10,
			"tf/maps/big.bsp": 100,
			"tf/materials/a.vtf": 10,
			"tf/sound/a.wav": 10,
		};
		const scan = await scanTf2(files, { maxFileBytes: 50, maxFiles: 2 });
		expect(names(scan)).toEqual(["maps/a.bsp", "materials/a.vtf"]);
		expect(scan.skipped).toEqual([
			{ path: "tf/maps/big.bsp", reason: "too_large" },
			{ path: "tf/sound/a.wav", reason: "limit" },
		]);
		const total = await scanTf2(files, { maxTotalBytes: 15 });
		expect(names(total)).toEqual(["maps/a.bsp"]);
	});

	test("a name that cannot be served is reported", async () => {
		const scan = await scanTf2({ "tf/maps/.hidden.bsp": 1 });
		expect(scan.files).toEqual([]);
		expect(scan.skipped).toEqual([
			{ path: "tf/maps/.hidden.bsp", reason: "name" },
		]);
	});

	test("a failed listing fails the scan", async () => {
		const failing = () => Promise.reject(new Error("offline"));
		await expect(
			scanFastDl(failing, "tf2", { folder: "tf", packs: "custom" })
		).rejects.toThrow("offline");
	});

	test("a file must be what its name says", () => {
		expect(contentMatches("maps/a.bsp", bytes("VBSP\x14"), 5)).toBe(true);
		expect(contentMatches("maps/a.bsp", bytes("rcon_password"), 13)).toBe(
			false
		);
		expect(contentMatches("a.vtx", bytes("\x07\0\0\0"), 4)).toBe(true);
		expect(contentMatches("a.vtx", bytes("\x07"), 1)).toBe(false);
		expect(contentMatches("a.vmt", bytes('"UnlitGeneric" { }'), 18)).toBe(true);
		expect(contentMatches("a.vmt", bytes("SQLite\0{"), 8)).toBe(false);
		expect(contentMatches("a.vmt", bytes("{}"), 1024 * 1024)).toBe(false);
		expect(contentMatches("a.mp3", bytes("\xff\xfb"), 2)).toBe(true);
		expect(contentMatches("a.mp3", bytes("\xff\x01"), 2)).toBe(false);
		expect(contentMatches("a.wav", bytes(""), 0)).toBe(false);
		expect(contentMatches("a.cfg", bytes("VBSP"), 4)).toBe(false);
		expect(contentMatches("a.constructor", bytes("VBSP"), 4)).toBe(false);
	});
});

const URL_A = "https://api.test/fastdl/aa/";
const URL_B = "https://api.test/fastdl/bb/";

describe("the lines in server.cfg", () => {
	test("are added once, replaced and removed without touching the rest", () => {
		const own = 'hostname "Mine"\nsv_downloadurl "https://own.test/tf/"\n';
		const first = withFastDlBlock(own, URL_A);
		expect(first.startsWith(own)).toBe(true);
		expect(first).toContain(`sv_downloadurl "${URL_A}"\n`);
		expect(first).toContain("sv_allowdownload 1\n");
		expect(withFastDlBlock(first, URL_A)).toBe(first);
		const second = withFastDlBlock(first, URL_B);
		expect(second).not.toContain(URL_A);
		expect(withoutFastDlBlock(second)).toBe(own);
		expect(ownDownloadUrl(second)).toBe("https://own.test/tf/");
	});

	test("keep Windows line endings and work in an empty file", () => {
		const own = 'hostname "Mine"\r\nmp_timelimit 30\r\n';
		const text = withFastDlBlock(own, URL_A);
		expect(text.replaceAll("\r\n", "")).not.toContain("\n");
		expect(withoutFastDlBlock(text)).toBe(own);
		expect(withoutFastDlBlock(withFastDlBlock("", URL_A))).toBe("");
	});

	test("a missing end marker does not take the owner's lines with it", () => {
		const cut = withFastDlBlock("a 1\n", URL_A)
			.split("\n")
			.filter((line) => !line.includes("end of FastDL"))
			.join("\n");
		expect(withoutFastDlBlock(`${cut}b 2\n`)).toBe("a 1\nb 2\n");
	});

	test("only a plain address is ever repeated to the console", () => {
		expect(ownDownloadUrl('sv_downloadurl "x;quit"\n')).toBe("");
		expect(ownDownloadUrl('sv_downloadurl "https://a.test/;quit"\n')).toBe("");
		expect(ownDownloadUrl("sv_downloadurl http://a.test/tf\n")).toBe(
			"http://a.test/tf"
		);
		expect(ownDownloadUrl("")).toBe("");
	});
});

describe("ranges", () => {
	test("one range is served, several or none give the whole file", () => {
		expect(parseRange("bytes=2-4", 10)).toEqual({ end: 4, start: 2 });
		expect(parseRange("bytes=2-", 10)).toEqual({ end: 9, start: 2 });
		expect(parseRange("bytes=-3", 10)).toEqual({ end: 9, start: 7 });
		expect(parseRange("bytes=2-400", 10)).toEqual({ end: 9, start: 2 });
		expect(parseRange("bytes=0-1,3-4", 10)).toBeNull();
		expect(parseRange("bytes=-", 10)).toBeNull();
		expect(parseRange(undefined, 10)).toBeNull();
		expect(() => parseRange("bytes=10-", 10)).toThrow(RangeNotSatisfiableError);
		expect(() => parseRange("bytes=-0", 10)).toThrow(RangeNotSatisfiableError);
	});
});

describe("the bucket settings", () => {
	const bucket = {
		PUBLIC_FILES_S3_ACCESS_KEY_ID: "id",
		PUBLIC_FILES_S3_BUCKET: "public-files",
		PUBLIC_FILES_S3_ENDPOINT: "https://s3.example.test",
		PUBLIC_FILES_S3_REGION: "auto",
		PUBLIC_FILES_S3_SECRET_ACCESS_KEY: "secret",
	};

	test("are off when empty and stop the start when incomplete", () => {
		expect(parsePublicFiles({ PUBLIC_FILES_S3_BUCKET: "" })).toBeNull();
		expect(parsePublicFiles({ BACKUP_S3_BUCKET: "backups" })).toBeNull();
		expect(parsePublicFiles(bucket)).toMatchObject({
			bucket: "public-files",
			prefix: "public-files/",
		});
		const { PUBLIC_FILES_S3_BUCKET: _bucket, ...partial } = bucket;
		expect(() => parsePublicFiles(partial)).toThrow("PUBLIC_FILES_S3_");
	});
});

describe("packing", () => {
	let folder = "";
	beforeAll(async () => {
		folder = await mkdtemp(join(tmpdir(), "fastdl-pack-"));
	});
	afterAll(async () => {
		await rm(folder, { force: true, recursive: true });
	});

	test.skipIf(Bun.which("bzip2") === null)(
		"the system's bzip2 packs a file the game can unpack",
		async () => {
			const source = join(folder, "raw");
			const target = join(folder, "packed");
			const content = `VBSP${"alchemy ".repeat(10_000)}`;
			await Bun.write(source, content);
			expect(await systemBzip2(source, target)).toBe(true);
			expect(await Bun.file(target).slice(0, 3).text()).toBe("BZh");
			expect(Bun.file(target).size).toBeLessThan(content.length);
			const proc = Bun.spawn(["bzip2", "-d", "-c"], {
				stdin: Bun.file(target),
				stdout: "pipe",
			});
			expect(await new Response(proc.stdout).text()).toBe(content);
		}
	);
});
