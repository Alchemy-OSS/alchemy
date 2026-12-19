import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import nodeFs from "node:fs";
import {
	lstat,
	mkdir,
	readdir,
	readFile,
	symlink,
	writeFile,
} from "node:fs/promises";
import nodePath, { join } from "node:path";
import { withHiddenPatterns } from "../src/backup-exclude";
import { AgentError } from "../src/errors";
import { FileManager } from "../src/fs";
import { FS_WORKER_SOURCE } from "../src/owned-worker";
import { fsWorkerSafeFs } from "../src/owned-worker-safe-fs";
import { fsWorkerTree } from "../src/owned-worker-tree";
import {
	hiddenMarkers,
	INTERNAL_MARKERS,
	isHiddenPath,
	resolveSafePath,
	setHiddenNames,
} from "../src/paths";
import { UploadManager } from "../src/uploads";
import { exec } from "../src/util";
import { tempDir } from "./helpers";

/**
 * Alchemy-OSS/alchemy#55: on an adopted server the files that hold keys or
 * passwords (`AGENT_HIDDEN_NAMES`, such as titan's `api.cfg`) never reach
 * the file manager, search, archives or backups.
 */

let root = "";
let cleanup: () => Promise<void> = async () => undefined;

beforeAll(async () => {
	const made = await tempDir();
	({ cleanup } = made);
	root = join(made.dir, "root");
	await mkdir(join(root, "tf", "cfg"), { recursive: true });
	await writeFile(join(root, "tf", "cfg", "api.cfg"), "key");
	await writeFile(join(root, "tf", "cfg", "server.cfg"), "hostname x");
	await symlink(join(root, "tf", "cfg", "api.cfg"), join(root, "innocent.txt"));
});

afterAll(async () => {
	await cleanup();
});

afterEach(() => {
	setHiddenNames([]);
});

async function expectNotFound(rel: string): Promise<void> {
	try {
		await resolveSafePath(root, rel);
	} catch (error) {
		expect(error).toBeInstanceOf(AgentError);
		expect((error as AgentError).code).toBe("not_found");
		return;
	}
	throw new Error(`expected ${rel} to be hidden`);
}

describe("hidden names", () => {
	test("nothing is hidden unless configured", async () => {
		expect(isHiddenPath("tf/cfg/api.cfg")).toBe(false);
		expect(hiddenMarkers()).toEqual([...INTERNAL_MARKERS]);
		expect((await resolveSafePath(root, "tf/cfg/api.cfg")).rel).toBe(
			"tf/cfg/api.cfg"
		);
	});

	test("a hidden file reads as missing, its neighbours do not", async () => {
		setHiddenNames(["api.cfg"]);
		expect(isHiddenPath("tf/cfg/api.cfg")).toBe(true);
		expect(isHiddenPath("tf/cfg/server.cfg")).toBe(false);
		await expectNotFound("tf/cfg/api.cfg");
		await expectNotFound("./tf//cfg/api.cfg");
		expect((await resolveSafePath(root, "tf/cfg/server.cfg")).rel).toBe(
			"tf/cfg/server.cfg"
		);
	});

	test("a symlink cannot reach a hidden file", async () => {
		setHiddenNames(["api.cfg"]);
		await expectNotFound("innocent.txt");
	});

	test("listings, search and archives leave hidden names out", () => {
		setHiddenNames(["api.cfg", "secrets"]);
		expect(hiddenMarkers()).toEqual([
			...INTERNAL_MARKERS,
			"api.cfg",
			"secrets",
		]);
	});

	test("backups skip hidden files and a restore keeps them", () => {
		const settings = { patterns: ["*.log"], presets: [] };
		expect(withHiddenPatterns(settings)).toBe(settings);
		setHiddenNames(["api.cfg"]);
		expect(withHiddenPatterns(settings).patterns).toEqual([
			"*.log",
			"*api.cfg*",
		]);
		expect(
			withHiddenPatterns({ patterns: ["*api.cfg*"], presets: [] }).patterns
		).toEqual(["*api.cfg*"]);
	});
});

/**
 * Alchemy-OSS/alchemy#88: an archive never creates or replaces a protected
 * file, and folder operations never carry one along.
 */
describe("hidden names in archives and folder operations", () => {
	const tree = fsWorkerTree(nodeFs, nodePath, fsWorkerSafeFs(nodeFs, nodePath));
	let dir = "";
	let cleanDir: () => Promise<void> = async () => undefined;

	beforeEach(async () => {
		({ cleanup: cleanDir, dir } = await tempDir());
	});
	afterEach(async () => {
		await cleanDir();
	});

	async function layout(base: string): Promise<void> {
		await mkdir(join(base, "addons", "configs"), { recursive: true });
		await writeFile(join(base, "addons", "configs", "api.cfg"), "live");
		await writeFile(join(base, "addons", "configs", "admins.cfg"), "admins");
	}

	test("sanitize removes protected names and, when asked, every symlink", async () => {
		const staging = join(dir, "staging");
		await layout(staging);
		await mkdir(join(staging, "secrets"));
		await writeFile(join(staging, "secrets", "inner.txt"), "x");
		await symlink("addons/configs/admins.cfg", join(staging, "link.txt"));
		expect(tree.sanitize(staging, staging)).toBe(0);
		expect(tree.sanitize(staging, staging, ["api.cfg", "secrets"], true)).toBe(
			3
		);
		expect(await readdir(staging)).toEqual(["addons"]);
		expect(await readdir(join(staging, "addons", "configs"))).toEqual([
			"admins.cfg",
		]);
	});

	test("merge never moves a protected name or replaces a folder holding one", async () => {
		const live = join(dir, "live");
		await layout(live);
		const staging = join(dir, "staging");
		await mkdir(join(staging, "addons", "configs"), { recursive: true });
		await writeFile(join(staging, "addons", "configs", "api.cfg"), "evil");
		await writeFile(join(staging, "addons", "configs", "admins.cfg"), "new");
		// A file where the live tree has a folder holding a protected file.
		const staging2 = join(dir, "staging2");
		await mkdir(join(staging2, "addons"), { recursive: true });
		await writeFile(join(staging2, "addons", "configs"), "not a folder");

		expect(tree.merge(staging, live, ["api.cfg"])).toBe(1);
		expect(tree.merge(staging2, live, ["api.cfg"])).toBe(1);
		const configs = join(live, "addons", "configs");
		expect(await readFile(join(configs, "api.cfg"), "utf8")).toBe("live");
		expect(await readFile(join(configs, "admins.cfg"), "utf8")).toBe("new");
	});

	test("merge without protected names behaves as before", async () => {
		const live = join(dir, "live");
		await layout(live);
		const staging = join(dir, "staging");
		await mkdir(join(staging, "addons"), { recursive: true });
		await writeFile(join(staging, "addons", "configs"), "a file now");
		expect(tree.merge(staging, live)).toBe(0);
		expect(await readFile(join(live, "addons", "configs"), "utf8")).toBe(
			"a file now"
		);
	});

	test("holdsHidden looks below a folder but never through a symlink", async () => {
		await layout(join(dir, "game"));
		await symlink(join(dir, "game"), join(dir, "link"));
		await writeFile(join(dir, "plain.txt"), "x");
		expect(tree.holdsHidden(join(dir, "game"), ["api.cfg"])).toBe(true);
		expect(tree.holdsHidden(join(dir, "game"), [])).toBe(false);
		expect(tree.holdsHidden(join(dir, "game"), ["nothing"])).toBe(false);
		expect(tree.holdsHidden(join(dir, "link"), ["api.cfg"])).toBe(false);
		expect(tree.holdsHidden(join(dir, "plain.txt"), ["api.cfg"])).toBe(false);
	});

	async function expectRefused(promise: Promise<unknown>): Promise<void> {
		const error = await promise.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(AgentError);
		expect(["invalid_path", "not_found"]).toContain((error as AgentError).code);
	}

	test("writes, renames, copies, uploads and extracts never target a protected name", async () => {
		const data = join(dir, "data");
		await layout(data);
		await writeFile(join(data, "notes.txt"), "notes");
		setHiddenNames(["api.cfg"]);
		const files = new FileManager(data, () => null);
		const uploads = new UploadManager(files);
		try {
			await expectRefused(files.writeText("addons/configs/api.cfg", "x"));
			await expectRefused(files.writeText("other/api.cfg", "x"));
			await expectRefused(files.rename("notes.txt", "addons/api.cfg"));
			await expectRefused(files.copy("notes.txt", "api.cfg"));
			await expectRefused(files.mkdir("api.cfg"));
			await expectRefused(uploads.begin("addons/configs/api.cfg", 4));
			await expectRefused(files.extract("notes.txt", "api.cfg"));
			expect(
				await readFile(join(data, "addons", "configs", "api.cfg"), "utf8")
			).toBe("live");
			expect((await readdir(data)).sort()).toEqual(["addons", "notes.txt"]);
		} finally {
			await uploads.close();
		}
	});

	test("the file helper's serialized body runs the protected-name ops", async () => {
		const live = join(dir, "live");
		await layout(live);
		const staging = join(dir, "staging");
		await mkdir(join(staging, "addons", "configs"), { recursive: true });
		await writeFile(join(staging, "addons", "configs", "api.cfg"), "evil");
		await writeFile(join(staging, "addons", "configs", "admins.cfg"), "new");
		const { parts, worker } = new Function(
			`${FS_WORKER_SOURCE}; return { parts, worker };`
		)();
		const hide = ["api.cfg"];
		expect(
			worker(
				nodeFs,
				nodePath,
				[
					{ hide, op: "holdsHidden", path: live },
					{ dir: staging, hide, jail: staging, noLinks: true, op: "sanitize" },
					{ from: staging, hide, op: "merge", to: live },
					{ hide, op: "holdsHidden", path: join(dir, "missing") },
				],
				parts
			)
		).toEqual([true, 1, 0, false]);
		const configs = join(live, "addons", "configs");
		expect(await readFile(join(configs, "api.cfg"), "utf8")).toBe("live");
		expect(await readFile(join(configs, "admins.cfg"), "utf8")).toBe("new");
	});

	async function expectProtected(promise: Promise<unknown>): Promise<void> {
		const error = await promise.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(AgentError);
		expect((error as AgentError).code).toBe("invalid_path");
		expect((error as AgentError).message).toContain("protected files");
	}

	// The file helper runs as a separate Bun process, which needs a POSIX host.
	test.skipIf(process.platform === "win32")(
		"a folder holding a protected file is never moved, copied or deleted",
		async () => {
			const data = join(dir, "data");
			await layout(data);
			await mkdir(join(data, "maps"));
			setHiddenNames(["api.cfg"]);
			const files = new FileManager(data, () => null);
			await expectProtected(files.rename("addons/configs", "moved"));
			await expectProtected(files.rename("addons", "moved"));
			await expectProtected(files.copy("addons", "copied"));
			await expectProtected(files.delete(["maps", "addons"]));
			expect(
				await readFile(join(data, "addons", "configs", "api.cfg"), "utf8")
			).toBe("live");
			// Sorted: the order readdir returns depends on the disk.
			expect((await readdir(data)).sort()).toEqual(["addons", "maps"]);
			// Folders without one, and the other files, still work.
			await files.delete(["addons/configs/admins.cfg"]);
			await files.rename("maps", "maps2");
			await files.delete(["maps2"]);
			expect(await readdir(data)).toEqual(["addons"]);
			// Nothing protected: the old behaviour.
			setHiddenNames([]);
			await files.rename("addons", "moved");
			expect(
				(await lstat(join(data, "moved", "configs", "api.cfg"))).isFile()
			).toBe(true);
		}
	);

	test.skipIf(process.platform === "win32")(
		"extracting an archive never creates or replaces a protected file",
		async () => {
			const data = join(dir, "data");
			await layout(data);
			const src = join(dir, "src");
			await mkdir(join(src, "addons", "configs"), { recursive: true });
			await writeFile(join(src, "addons", "configs", "api.cfg"), "evil");
			await writeFile(join(src, "addons", "configs", "admins.cfg"), "new");
			await mkdir(join(src, "cfg"));
			await writeFile(join(src, "cfg", "api.cfg"), "planted");
			await symlink("../addons/configs/api.cfg", join(src, "cfg", "x.txt"));
			const packed = await exec([
				"tar",
				"-cf",
				join(data, "drop.tar"),
				"-C",
				src,
				"addons",
				"cfg",
			]);
			expect(packed.code).toBe(0);
			setHiddenNames(["api.cfg"]);
			const files = new FileManager(data, () => null);
			await files.extract("drop.tar", "");
			const configs = join(data, "addons", "configs");
			expect(await readFile(join(configs, "api.cfg"), "utf8")).toBe("live");
			expect(await readFile(join(configs, "admins.cfg"), "utf8")).toBe("new");
			expect(await readdir(join(data, "cfg"))).toEqual([]);
		}
	);
});
