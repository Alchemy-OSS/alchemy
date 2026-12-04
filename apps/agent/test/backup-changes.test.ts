import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Backup } from "@alchemy/shared/protocol";
import { BACKUP_FIND_ARGS } from "../src/backup-archive-rules";
import {
	BackupChangeTracker,
	type ChangeFacts,
	countsAsChange,
	decideBackupChange,
	FINGERPRINT_FIND_ARGS,
	FINGERPRINT_REUSE_MS,
	fingerprintDataDir,
} from "../src/backup-changes";
import type { RpcHandlers } from "../src/rpc";
import { tempDir } from "./helpers";

const SHA256_HEX = /^[0-9a-f]{64}$/;
const record = { backupId: "bk_a", fingerprint: "f1", takenAt: 1000 };

const facts = (overrides: Partial<ChangeFacts> = {}): ChangeFacts => ({
	backup: { status: "ready" },
	current: "f2",
	gameStartedAt: null,
	idleSince: null,
	lastChangeAt: null,
	record,
	...overrides,
});

describe("decideBackupChange", () => {
	test("no earlier backup of the schedule counts as changed", () => {
		expect(decideBackupChange(facts({ record: null }))).toEqual({
			changed: true,
			reason: "no_previous_backup",
		});
		expect(decideBackupChange(facts({ backup: null })).reason).toBe(
			"no_previous_backup"
		);
		expect(
			decideBackupChange(facts({ backup: { status: "failed" } })).changed
		).toBe(true);
	});

	test("a failed walk counts as changed", () => {
		expect(decideBackupChange(facts({ current: null }))).toEqual({
			changed: true,
			reason: "check_failed",
		});
	});

	test("an equal fingerprint is unchanged, even after panel activity", () => {
		expect(
			decideBackupChange(facts({ current: "f1", lastChangeAt: 5000 }))
		).toEqual({ changed: false, reason: "no_file_changed" });
	});

	test("a change made through the agent since the fingerprint counts", () => {
		expect(
			decideBackupChange(
				facts({ gameStartedAt: 0, idleSince: 0, lastChangeAt: 1000 })
			)
		).toEqual({ changed: true, reason: "owner_changes" });
	});

	test("an older change made through the agent does not count", () => {
		expect(
			decideBackupChange(
				facts({ gameStartedAt: 0, idleSince: 500, lastChangeAt: 999 })
			)
		).toEqual({ changed: false, reason: "only_game_saves" });
	});

	test("game saves while it ran idle the whole time are skipped", () => {
		expect(
			decideBackupChange(facts({ gameStartedAt: 1000, idleSince: 1000 }))
		).toEqual({ changed: false, reason: "only_game_saves" });
	});

	test("players online, a restart or a stopped game count as changed", () => {
		// Players seen after the backup: the idle run started later.
		expect(
			decideBackupChange(facts({ gameStartedAt: 0, idleSince: 1001 }))
		).toEqual({ changed: true, reason: "files_changed" });
		// Unknown or non-zero player count right now.
		expect(
			decideBackupChange(facts({ gameStartedAt: 0, idleSince: null })).changed
		).toBe(true);
		// Restarted between two player polls.
		expect(
			decideBackupChange(facts({ gameStartedAt: 1001, idleSince: 0 })).changed
		).toBe(true);
		// Game not running: someone else wrote the files.
		expect(
			decideBackupChange(facts({ gameStartedAt: null, idleSince: 0 })).changed
		).toBe(true);
	});
});

describe("countsAsChange", () => {
	test("writes count, reads, backups, commands and power do not", () => {
		for (const method of [
			"fs.writeText",
			"fs.uploadEnd",
			"fs.delete",
			"fs.pull",
			"backup.restore",
			"world.import",
			"config.apply",
			"game.reinstall",
		] as const) {
			expect(countsAsChange(method)).toBe(true);
		}
		for (const method of [
			"fs.list",
			"fs.readText",
			"status.get",
			"players.list",
			"backup.create",
			"backup.delete",
			"backup.list",
			"backup.changes",
			"power.restart",
			"world.list",
		] as const) {
			expect(countsAsChange(method)).toBe(false);
		}
	});

	test("console commands count unless they only talk, list or save", () => {
		for (const command of [
			"say Backup in 5 minutes",
			"/save-all flush",
			"SAVE-OFF",
			"save hold",
			"  list uuids",
		]) {
			expect(countsAsChange("console.command", { command })).toBe(false);
		}
		for (const command of [
			"give Steve diamond 64",
			"/fill 0 0 0 10 10 10 air",
			"op Steve",
			"saveall",
			"",
		]) {
			expect(countsAsChange("console.command", { command })).toBe(true);
		}
		// Unknown params shape: count it.
		expect(countsAsChange("console.command", {})).toBe(true);
	});
});

test("the fingerprint walks exactly what a backup archives", () => {
	expect(BACKUP_FIND_ARGS.at(-1)).toBe("-print0");
	expect(FINGERPRINT_FIND_ARGS.slice(0, -2)).toEqual(
		BACKUP_FIND_ARGS.slice(0, -1)
	);
	expect(FINGERPRINT_FIND_ARGS.slice(-2)).toEqual([
		"-printf",
		"%y %s %T@ %C@ %P\\0",
	]);
});

describe("BackupChangeTracker", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;
	let clock = 0;
	let walks = 0;
	let fingerprint: string | null = "f1";
	let backups: Backup[] = [];
	let idleSince: number | null = null;
	const game = { isRunning: false, uptimeSeconds: 0 };

	const tracker = () =>
		new BackupChangeTracker({
			dataDir: dir,
			fingerprint: () => {
				walks += 1;
				return Promise.resolve(fingerprint);
			},
			game,
			idleSince: () => idleSince,
			listBackups: () => Promise.resolve({ backups }),
			now: () => clock,
			owner: () => null,
			stateFile: join(dir, "backup-changes.state"),
		});

	const backup = (id: string, status: Backup["status"] = "ready"): Backup => ({
		createdAt: clock,
		id,
		name: id,
		scheduleId: "sch_1",
		sizeBytes: 1,
		status,
	});

	const handlersFor = (calls: string[]) =>
		({
			"backup.create": (params: { name: string; scheduleId?: string }) => {
				calls.push(`create:${params.name}`);
				const created = backup(params.name, "creating");
				backups = [created, ...backups];
				return Promise.resolve(created);
			},
			"console.command": (params: { command: string }) => {
				calls.push(`command:${params.command}`);
				return Promise.resolve({ ok: true });
			},
			"fs.list": () => {
				calls.push("list");
				return Promise.resolve({ entries: [] });
			},
			"fs.writeText": () => {
				calls.push("write");
				return Promise.resolve({ ok: true });
			},
		}) as unknown as RpcHandlers;

	const markReady = (id: string) => {
		backups = backups.map((entry) =>
			entry.id === id ? { ...entry, status: "ready" } : entry
		);
	};

	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
		clock = 10_000;
		walks = 0;
		fingerprint = "f1";
		backups = [];
		idleSince = null;
		game.isRunning = false;
		game.uptimeSeconds = 0;
	});
	afterEach(async () => {
		await cleanup();
	});

	test("first check is changed; a scheduled backup records the fingerprint", async () => {
		const changes = tracker();
		expect(await changes.changes("sch_1")).toEqual({
			changed: true,
			reason: "no_previous_backup",
		});
		expect(walks).toBe(0);
		const calls: string[] = [];
		const handlers = changes.track(handlersFor(calls));
		await handlers["backup.create"]({ name: "bk_1", scheduleId: "sch_1" });
		expect(calls).toEqual(["create:bk_1"]);
		expect(walks).toBe(1);
		// Still creating: not comparable yet.
		expect((await changes.changes("sch_1")).reason).toBe("no_previous_backup");
		markReady("bk_1");
		clock += 60_000;
		expect(await changes.changes("sch_1")).toEqual({
			changed: false,
			reason: "no_file_changed",
		});
		// Persisted on disk for the next agent start.
		const saved = JSON.parse(
			await readFile(join(dir, "backup-changes.state"), "utf8")
		);
		expect(saved.schedules.sch_1).toEqual({
			backupId: "bk_1",
			fingerprint: "f1",
			takenAt: 10_000,
		});
		expect(await tracker().changes("sch_1")).toEqual({
			changed: false,
			reason: "no_file_changed",
		});
		// Another schedule has nothing to compare with.
		expect((await changes.changes("sch_2")).changed).toBe(true);
	});

	test("manual backups record nothing and do not walk", async () => {
		const changes = tracker();
		const handlers = changes.track(handlersFor([]));
		await handlers["backup.create"]({ name: "bk_manual" });
		expect(walks).toBe(0);
		markReady("bk_manual");
		expect((await changes.changes("sch_1")).changed).toBe(true);
	});

	test("panel writes after the backup count; reads do not", async () => {
		const changes = tracker();
		const calls: string[] = [];
		const handlers = changes.track(handlersFor(calls));
		game.isRunning = true;
		idleSince = 0;
		await handlers["backup.create"]({ name: "bk_1", scheduleId: "sch_1" });
		markReady("bk_1");
		fingerprint = "f2";
		clock += 60_000;
		game.uptimeSeconds = 120;
		await handlers["fs.list"]({ path: "/" } as never);
		expect(await changes.changes("sch_1")).toEqual({
			changed: false,
			reason: "only_game_saves",
		});
		await handlers["fs.writeText"]({ content: "x", path: "a" } as never);
		expect(calls).toEqual(["create:bk_1", "list", "write"]);
		expect(await changes.changes("sch_1")).toEqual({
			changed: true,
			reason: "owner_changes",
		});
	});

	test("a world-changing console command counts; say and save do not", async () => {
		const changes = tracker();
		const calls: string[] = [];
		const handlers = changes.track(handlersFor(calls));
		game.isRunning = true;
		idleSince = 0;
		await handlers["backup.create"]({ name: "bk_1", scheduleId: "sch_1" });
		markReady("bk_1");
		fingerprint = "f2";
		clock += 60_000;
		game.uptimeSeconds = 120;
		await handlers["console.command"]({ command: "say Backup soon" });
		await handlers["console.command"]({ command: "save-all" });
		expect((await changes.changes("sch_1")).reason).toBe("only_game_saves");
		await handlers["console.command"]({ command: "give Steve diamond 1" });
		expect(calls).toEqual([
			"create:bk_1",
			"command:say Backup soon",
			"command:save-all",
			"command:give Steve diamond 1",
		]);
		expect((await changes.changes("sch_1")).reason).toBe("owner_changes");
	});

	test("a failed panel write still counts as a change", async () => {
		const changes = tracker();
		const handlers = changes.track({
			...handlersFor([]),
			"fs.writeText": () => Promise.reject(new Error("disk full")),
		} as unknown as RpcHandlers);
		game.isRunning = true;
		idleSince = 0;
		await handlers["backup.create"]({ name: "bk_1", scheduleId: "sch_1" });
		markReady("bk_1");
		fingerprint = "f2";
		clock += 60_000;
		game.uptimeSeconds = 120;
		await expect(
			handlers["fs.writeText"]({ content: "x", path: "a" } as never)
		).rejects.toThrow("disk full");
		expect((await changes.changes("sch_1")).reason).toBe("owner_changes");
	});

	test("an SFTP session counts as a change", async () => {
		const changes = tracker();
		const handlers = changes.track(handlersFor([]));
		await handlers["backup.create"]({ name: "bk_1", scheduleId: "sch_1" });
		markReady("bk_1");
		fingerprint = "f2";
		clock += 1000;
		changes.noteChange();
		expect((await changes.changes("sch_1")).reason).toBe("owner_changes");
	});

	test("a deleted base backup or a failed walk counts as changed", async () => {
		const changes = tracker();
		const handlers = changes.track(handlersFor([]));
		await handlers["backup.create"]({ name: "bk_1", scheduleId: "sch_1" });
		markReady("bk_1");
		fingerprint = null;
		clock += FINGERPRINT_REUSE_MS;
		expect((await changes.changes("sch_1")).reason).toBe("check_failed");
		backups = [];
		expect((await changes.changes("sch_1")).reason).toBe("no_previous_backup");
	});

	test("a backup right after a check reuses its walk; a check always walks", async () => {
		const changes = tracker();
		const handlers = changes.track(handlersFor([]));
		await handlers["backup.create"]({ name: "bk_1", scheduleId: "sch_1" });
		markReady("bk_1");
		expect(walks).toBe(1);
		clock += 1000;
		fingerprint = "f2";
		await changes.changes("sch_1");
		expect(walks).toBe(2);
		await changes.changes("sch_1");
		expect(walks).toBe(3);
		clock += 1000;
		await handlers["backup.create"]({ name: "bk_2", scheduleId: "sch_1" });
		expect(walks).toBe(3);
		const saved = JSON.parse(
			await readFile(join(dir, "backup-changes.state"), "utf8")
		);
		expect(saved.schedules.sch_1).toEqual({
			backupId: "bk_2",
			fingerprint: "f2",
			takenAt: 11_000,
		});
	});

	test("a refused backup keeps the previous record", async () => {
		const changes = tracker();
		const handlers = changes.track(handlersFor([]));
		await handlers["backup.create"]({ name: "bk_1", scheduleId: "sch_1" });
		markReady("bk_1");
		const refusing = changes.track({
			"backup.create": () => Promise.reject(new Error("busy")),
		} as unknown as RpcHandlers);
		fingerprint = "f2";
		clock += FINGERPRINT_REUSE_MS + 1;
		await expect(
			refusing["backup.create"]({ name: "bk_2", scheduleId: "sch_1" })
		).rejects.toThrow("busy");
		const saved = JSON.parse(
			await readFile(join(dir, "backup-changes.state"), "utf8")
		);
		expect(saved.schedules.sch_1.backupId).toBe("bk_1");
	});
});

describe.skipIf(process.platform === "win32")("fingerprintDataDir", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;

	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
		await mkdir(join(dir, "world"));
		await writeFile(join(dir, "world/level.dat"), "level");
		await writeFile(join(dir, "server.properties"), "motd=hi");
	});
	afterEach(async () => {
		await cleanup();
	});

	test("stable for unchanged files, different after a write", async () => {
		const first = await fingerprintDataDir(dir, null);
		expect(first).toMatch(SHA256_HEX);
		expect(await fingerprintDataDir(dir, null)).toBe(first);
		const later = new Date(Date.now() + 5000);
		await writeFile(join(dir, "world/level.dat"), "level2");
		await utimes(join(dir, "world/level.dat"), later, later);
		expect(await fingerprintDataDir(dir, null)).not.toBe(first);
	});

	test("agent temp files are left out like in the backup", async () => {
		// In the data root, whose own times are not part of the fingerprint
		// (a new entry elsewhere changes its folder's times, which counts).
		const before = await fingerprintDataDir(dir, null);
		await writeFile(join(dir, "a.alchemy-upload-x1"), "partial");
		expect(before).not.toBeNull();
		expect(await fingerprintDataDir(dir, null)).toBe(before);
		await writeFile(join(dir, "new.dat"), "real");
		expect(await fingerprintDataDir(dir, null)).not.toBe(before);
	});

	test("a missing data folder gives null", async () => {
		expect(await fingerprintDataDir(join(dir, "missing"), null)).toBeNull();
	});
});
