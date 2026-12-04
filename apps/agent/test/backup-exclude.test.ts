import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
	BackupExcludeMatcher,
	type BackupExcludeSettings,
} from "@alchemy/shared/backup-exclude";
import type { AgentEvent, Backup } from "@alchemy/shared/protocol";
import { BACKUP_FIND_ARGS } from "../src/backup-archive-rules";
import {
	EXCLUDE_FILE,
	ExcludeStreamFilter,
	excludeFindArgs,
	findWorldRoots,
	planKeepBack,
	readExcludeSettings,
	writeExcludeSettings,
} from "../src/backup-exclude";
import { BackupManager } from "../src/backups";
import type { DiskUsage } from "../src/disk";
import type { GameManager } from "../src/game";
import { tempDir, waitFor } from "./helpers";

const GIB = 1024 ** 3;
const TRAILING_SLASH = /\/$/;
/** `find` and GNU `tar` are only there on the Linux VMs and CI. */
const hasUnixTools = process.platform !== "win32";

let base = "";
let dataDir = "";
let backupDir = "";
let cleanup: () => Promise<void> = async () => undefined;
let events: AgentEvent[] = [];
let lines: string[] = [];

const stoppedGame = {
	config: null,
	exclusive: async <T>(
		fn: (ops: {
			start: () => Promise<void>;
			stop: () => Promise<void>;
		}) => Promise<T>
	) => await fn({ start: async () => undefined, stop: async () => undefined }),
	isRunning: false,
	systemLine: (line: string) => lines.push(line),
} as unknown as GameManager;

const plentyOfSpace = async (): Promise<DiskUsage> => ({
	freeBytes: 100 * GIB,
	totalBytes: 200 * GIB,
	usedBytes: 100 * GIB,
	usedPct: 50,
});

const manager = () =>
	new BackupManager({
		backupDir,
		dataDir,
		diskUsage: plentyOfSpace,
		emit: (event) => events.push(event),
		game: stoppedGame,
	});

async function put(root: string, rel: string, content = rel): Promise<void> {
	await mkdir(dirname(join(root, rel)), { recursive: true });
	await writeFile(join(root, rel), content);
}

async function exists(path: string): Promise<boolean> {
	return await stat(path).then(
		() => true,
		() => false
	);
}

/** The restore steps under test (private on BackupManager). */
interface RestoreInternals {
	finishRestore: (
		done: string,
		backupExclude: BackupExcludeSettings | undefined
	) => Promise<void>;
	keepExcluded: (
		aside: string,
		backupExclude: BackupExcludeSettings | undefined
	) => Promise<boolean>;
}

const internals = (backups: BackupManager) =>
	backups as unknown as RestoreInternals;

const settings = (
	presets: BackupExcludeSettings["presets"],
	patterns: string[] = []
): BackupExcludeSettings => ({ patterns, presets });

beforeEach(async () => {
	const t = await tempDir();
	({ cleanup } = t);
	base = t.dir;
	dataDir = join(base, "data");
	backupDir = join(base, "backups");
	await mkdir(dataDir);
	await mkdir(backupDir);
	events = [];
	lines = [];
});
afterEach(async () => {
	await cleanup();
});

/** Run a `find -print0` style listing through the filter in small chunks. */
function filterListing(
	matcher: BackupExcludeMatcher,
	paths: (string | Uint8Array)[],
	chunkSize = 7
): string[] {
	const encoder = new TextEncoder();
	const parts = paths.map((p) =>
		typeof p === "string" ? encoder.encode(`${p}\0`) : p
	);
	const listing = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
	let at = 0;
	for (const part of parts) {
		listing.set(part, at);
		at += part.byteLength;
	}
	const filter = new ExcludeStreamFilter(matcher);
	const out: Uint8Array[] = [];
	for (let i = 0; i < listing.byteLength; i += chunkSize) {
		out.push(filter.push(listing.subarray(i, i + chunkSize)));
	}
	out.push(filter.end());
	const text = new TextDecoder().decode(
		new Uint8Array(out.flatMap((chunk) => [...chunk]))
	);
	return text.split("\0").filter((entry) => entry !== "");
}

describe("listing filter", () => {
	test("drops excluded entries and everything below them", () => {
		const matcher = new BackupExcludeMatcher(
			settings(["logs", "crash-reports"], ["*.zip"])
		);
		const kept = filterListing(matcher, [
			"./server.properties",
			"./logs",
			"./logs/latest.log",
			"./logs/old",
			"./logs/old/1.log.gz",
			"./world",
			"./world/level.dat",
			"./world/region",
			"./world/region/r.0.0.mca",
			"./crash-reports",
			"./crash-reports/crash-1.txt",
			"./hs_err_pid9.log",
			"./exports",
			"./exports/world.zip",
			"./plugins",
			"./plugins/x",
			"./plugins/x/logs",
			"./plugins/x/logs/a.txt",
			"./plugins/x/config.yml",
		]);
		expect(kept).toEqual([
			"./server.properties",
			"./world",
			"./world/level.dat",
			"./world/region",
			"./world/region/r.0.0.mca",
			"./exports",
			"./plugins",
			"./plugins/x",
			"./plugins/x/config.yml",
		]);
	});

	test("world data below a folder a preset leaves out stays in", () => {
		const matcher = new BackupExcludeMatcher(settings(["caches"]));
		expect(
			filterListing(matcher, [
				"./cache",
				"./cache/mojang.jar",
				"./cache/world",
				"./cache/world/level.dat",
				"./cache/world/region",
				"./cache/world/region/r.0.0.mca",
			])
		).toEqual([
			"./cache/world/level.dat",
			"./cache/world/region",
			"./cache/world/region/r.0.0.mca",
		]);
	});

	test("a world folder named like a preset is kept whole", () => {
		const matcher = new BackupExcludeMatcher(settings(["logs"]), {
			worldRoots: ["logs"],
		});
		expect(
			filterListing(matcher, [
				"./logs",
				"./logs/level.dat",
				"./logs/session.lock",
				"./plugins/x/logs",
				"./plugins/x/logs/a.txt",
			])
		).toEqual(["./logs", "./logs/level.dat", "./logs/session.lock"]);
	});

	test("passes names that are not UTF-8 through byte for byte", () => {
		const matcher = new BackupExcludeMatcher(settings(["logs"]));
		const odd = new Uint8Array([0x2e, 0x2f, 0x61, 0xff, 0x62, 0]);
		const filter = new ExcludeStreamFilter(matcher);
		expect([...filter.push(odd)]).toEqual([...odd]);
		expect(filter.dropped).toBe(0);
	});

	test("a last entry without NUL is still handled", () => {
		const matcher = new BackupExcludeMatcher(settings([], ["b"]));
		const filter = new ExcludeStreamFilter(matcher);
		const encoder = new TextEncoder();
		expect(
			new TextDecoder().decode(filter.push(encoder.encode("./a\0./c")))
		).toBe("./a\0");
		expect(new TextDecoder().decode(filter.end())).toBe("./c\0");
		filter.push(encoder.encode("./b"));
		expect(filter.end().byteLength).toBe(0);
		expect(filter.dropped).toBe(1);
	});
});

describe("find arguments", () => {
	test("literal patterns and map tiles are pruned, wildcards are not", () => {
		const matcher = new BackupExcludeMatcher(
			settings(["logs", "map-tiles"], ["/exports", "node_modules", "*.zip"])
		);
		const args = excludeFindArgs(BACKUP_FIND_ARGS, matcher);
		const close = args.indexOf(")");
		expect(args.slice(close - 15, close)).toEqual([
			"-o",
			"-path",
			"./exports",
			"-o",
			"-name",
			"node_modules",
			"-o",
			"-path",
			"./plugins/dynmap/web/tiles",
			"-o",
			"-path",
			"./dynmap/web/tiles",
			"-o",
			"-path",
			"./bluemap/web/maps",
		]);
		expect(args.slice(close)).toEqual(
			BACKUP_FIND_ARGS.slice(BACKUP_FIND_ARGS.indexOf(")"))
		);
		// The logs preset is never pruned: world data below it must be seen.
		expect(args).not.toContain("logs");
		expect(args).not.toContain("*.zip");
	});

	test("an empty list leaves the arguments as they were", () => {
		expect(
			excludeFindArgs(BACKUP_FIND_ARGS, new BackupExcludeMatcher(settings([])))
		).toEqual([...BACKUP_FIND_ARGS]);
	});
});

describe("world folders on disk", () => {
	test("finds Java, split and Bedrock worlds, skips other folders", async () => {
		await put(dataDir, "world/level.dat");
		await put(dataDir, "world_nether/DIM-1/region/r.0.0.mca");
		await put(dataDir, "logs/region/r.0.0.mca");
		await put(dataDir, "worlds/Bedrock level/db/CURRENT");
		await put(dataDir, "plugins/x/config.yml");
		await put(dataDir, "level.dat");
		expect((await findWorldRoots(dataDir)).sort()).toEqual([
			"logs",
			"world",
			"world_nether",
			"worlds/Bedrock level",
		]);
		expect(await findWorldRoots(join(base, "missing"))).toEqual([]);
	});
});

describe("stored list", () => {
	test("missing, written, and broken files", async () => {
		expect(await readExcludeSettings(backupDir)).toBeNull();
		await writeExcludeSettings(backupDir, settings(["logs"], ["*.zip"]));
		expect(await readExcludeSettings(backupDir)).toEqual(
			settings(["logs"], ["*.zip"])
		);
		await writeFile(join(backupDir, EXCLUDE_FILE), "{not json");
		expect(await readExcludeSettings(backupDir)).toEqual(settings([]));
		await writeFile(
			join(backupDir, EXCLUDE_FILE),
			JSON.stringify({ patterns: ["*"] })
		);
		expect(await readExcludeSettings(backupDir)).toEqual(settings([]));
	});

	test("a new server starts with logs and crash reports left out", async () => {
		const backups = manager();
		await backups.init();
		expect(await backups.getExclude()).toEqual({
			settings: settings(["logs", "crash-reports"]),
		});
		// The listing never reads the list as a backup.
		expect(await backups.list()).toEqual({ backups: [] });
	});

	test("an existing server keeps backing up everything", async () => {
		await put(dataDir, "world/level.dat");
		const backups = manager();
		await backups.init();
		expect(await backups.getExclude()).toEqual({ settings: settings([]) });
	});

	test("an existing server without data but with backups is not new", async () => {
		const old: Backup = {
			createdAt: 1,
			id: "bk_old_1",
			name: "old",
			sizeBytes: 1,
			status: "ready",
		};
		await writeFile(join(backupDir, `${old.id}.json`), JSON.stringify(old));
		await manager().init();
		expect(await readExcludeSettings(backupDir)).toEqual(settings([]));
	});

	test("the owner's choice survives restarts", async () => {
		const backups = manager();
		await backups.init();
		expect(
			await backups.setExclude(settings(["caches"], ["/exports"]))
		).toEqual({ settings: settings(["caches"], ["/exports"]) });
		await put(dataDir, "world/level.dat");
		await manager().init();
		expect(await manager().getExclude()).toEqual({
			settings: settings(["caches"], ["/exports"]),
		});
		expect(await readdir(backupDir)).toEqual([EXCLUDE_FILE]);
	});
});

describe("restore keeps what backups leave out", () => {
	test("plans the missing excluded entries, restored files win", async () => {
		const aside = join(base, "aside");
		await put(aside, "logs/latest.log", "current log");
		await put(aside, "crash-reports/crash-1.txt");
		await put(aside, "world/level.dat", "current world");
		await put(aside, "plugins/x/logs/a.txt");
		await put(aside, "plugins/x/config.yml", "current config");
		await put(aside, "cache/mojang.jar");
		await put(aside, "cache/saved/region/r.0.0.mca", "copied world");
		// The restored data (what the backup held).
		await put(dataDir, "world/level.dat", "restored world");
		await put(dataDir, "plugins/x/config.yml", "restored config");
		await put(dataDir, "cache/saved/region/r.0.0.mca", "restored copy");
		const matcher = new BackupExcludeMatcher(
			settings(["logs", "crash-reports", "caches"]),
			{ worldRoots: await findWorldRoots(aside) }
		);
		expect((await planKeepBack(aside, dataDir, matcher)).sort()).toEqual([
			"cache/mojang.jar",
			"crash-reports",
			"logs",
			"plugins/x/logs",
		]);
		expect(
			await planKeepBack(aside, dataDir, new BackupExcludeMatcher(settings([])))
		).toEqual([]);
	});

	// The owner file helper (owned.ts runFsOps) does not run on Windows.
	test.skipIf(!hasUnixTools)(
		"moves them back, creating missing folders",
		async () => {
			const aside = join(base, ".alchemy-restored-abc");
			await put(aside, "logs/latest.log", "current log");
			await put(aside, "plugins/dynmap/web/tiles/world/a.png", "tile");
			await put(aside, "server.properties", "current");
			await put(dataDir, "server.properties", "restored");
			await writeExcludeSettings(backupDir, settings(["logs"]));
			const backups = internals(manager());
			// The backup itself left out map tiles; today's list only logs.
			await backups.keepExcluded(aside, settings(["map-tiles"]));
			expect(await readFile(join(dataDir, "logs/latest.log"), "utf8")).toBe(
				"current log"
			);
			expect(
				await readFile(
					join(dataDir, "plugins/dynmap/web/tiles/world/a.png"),
					"utf8"
				)
			).toBe("tile");
			expect(await readFile(join(dataDir, "server.properties"), "utf8")).toBe(
				"restored"
			);
			expect(await exists(join(aside, "logs"))).toBe(false);
			expect(lines).toEqual([
				"Kept 2 files and folders that backups leave out.",
			]);
		}
	);

	test("the old data is not deleted when a left out entry cannot be kept", async () => {
		const done = join(base, ".alchemy-restored-keep");
		await put(done, "logs/latest.log", "current log");
		const backups = internals(manager());
		const finish = (allKept: boolean | Error) => {
			backups.keepExcluded = () =>
				allKept instanceof Error
					? Promise.reject(allKept)
					: Promise.resolve(allKept);
			return backups.finishRestore(done, undefined);
		};
		await finish(false);
		expect(await exists(join(done, "logs/latest.log"))).toBe(true);
		await finish(new Error("helper failed"));
		expect(await exists(join(done, "logs/latest.log"))).toBe(true);
		await finish(true);
		expect(await exists(done)).toBe(false);
	});

	test.skipIf(!hasUnixTools)(
		"a restore stopped before cleanup keeps the left out files on the next start",
		async () => {
			const done = join(base, ".alchemy-restored-crash");
			await put(done, "logs/latest.log", "current log");
			await put(done, "plugins/dynmap/web/tiles/world/a.png", "tile");
			await put(done, "server.properties", "current");
			await put(dataDir, "server.properties", "restored");
			await writeExcludeSettings(backupDir, settings(["logs"]));
			// The backup being restored left out map tiles.
			const restoring = {
				createdAt: 1,
				exclude: settings(["map-tiles"]),
				id: "bk_restoring_1",
				name: "restoring",
				sizeBytes: 1,
				status: "restoring",
			};
			await writeFile(
				join(backupDir, `${restoring.id}.json`),
				JSON.stringify(restoring)
			);
			await manager().init();
			expect(await readFile(join(dataDir, "logs/latest.log"), "utf8")).toBe(
				"current log"
			);
			expect(
				await readFile(
					join(dataDir, "plugins/dynmap/web/tiles/world/a.png"),
					"utf8"
				)
			).toBe("tile");
			expect(await readFile(join(dataDir, "server.properties"), "utf8")).toBe(
				"restored"
			);
			expect(await exists(done)).toBe(false);
		}
	);

	test.skipIf(!hasUnixTools)(
		"a backup leaves out logs, keeps worlds, and the restore keeps today's logs",
		async () => {
			await put(dataDir, "server.properties", "v1");
			await put(dataDir, "logs/latest.log", "old log");
			await put(dataDir, "crash-reports/crash-1.txt");
			await put(dataDir, "world/level.dat", "v1");
			await put(dataDir, "world/region/r.0.0.mca", "v1");
			await put(dataDir, "worlds/logs/db/000001.log", "bedrock journal");
			const backups = manager();
			await backups.setExclude(settings(["logs", "crash-reports"]));
			const created = await backups.create("test");
			await waitFor(
				() =>
					events.some(
						(e) =>
							e.event === "backup" &&
							e.backup.id === created.id &&
							e.backup.status === "ready"
					),
				{ message: "backup did not finish", timeoutMs: 20_000 }
			);
			const listing = Bun.spawnSync([
				"tar",
				"-tzf",
				join(backupDir, `${created.id}.tar.gz`),
			])
				.stdout.toString()
				.split("\n")
				.filter(Boolean)
				.map((entry) => entry.replace(TRAILING_SLASH, ""))
				.sort();
			expect(listing).toEqual([
				"./server.properties",
				"./world",
				"./world/level.dat",
				"./world/region",
				"./world/region/r.0.0.mca",
				"./worlds",
				"./worlds/logs",
				"./worlds/logs/db",
				"./worlds/logs/db/000001.log",
			]);
			const meta = JSON.parse(
				await readFile(join(backupDir, `${created.id}.json`), "utf8")
			);
			expect(meta.exclude).toEqual(settings(["logs", "crash-reports"]));
			expect(
				(await backups.list()).backups[0] as Record<string, unknown>
			).not.toHaveProperty("exclude");

			await put(dataDir, "logs/latest.log", "new log");
			await put(dataDir, "server.properties", "v2");
			await backups.restore(created.id);
			expect(await readFile(join(dataDir, "server.properties"), "utf8")).toBe(
				"v1"
			);
			expect(await readFile(join(dataDir, "logs/latest.log"), "utf8")).toBe(
				"new log"
			);
			expect(await exists(join(dataDir, "crash-reports/crash-1.txt"))).toBe(
				true
			);
		}
	);
});
