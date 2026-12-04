import { describe, expect, test } from "bun:test";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { AgentEvent } from "@alchemy/shared/protocol";

import { BackupManager } from "../src/backups";
import { dumpPath, ownedDumpFiles } from "../src/databases/dump-files";
import { DatabaseManager } from "../src/databases/manager";
import { SimulatedDatabaseDriver } from "../src/databases/simulated-driver";
import type { GameManager } from "../src/game";
import {
	codeOf,
	dirs,
	dockerManager,
	fakeRunner,
	mysqlDatabase,
	NEW_PASSWORD,
	PASSWORD,
	setUpDatabaseDirs,
	simulatedManager,
} from "./databases-fixtures";
import { waitFor } from "./helpers";

setUpDatabaseDirs();

describe("simulated driver", () => {
	test("create, rotate and delete round trip without storing a password", async () => {
		const { driver, manager } = simulatedManager();
		expect(await manager.create(mysqlDatabase)).toEqual({
			ok: true,
			simulated: true,
		});
		expect((await driver.read()).engines.mysql?.databases.luckperms).toEqual({
			createdAt: 1_800_000_000_000,
			passwordVersion: 1,
			user: "luckperms",
		});
		expect(await manager.list()).toEqual({
			engines: [
				{
					databases: [
						{
							createdAt: 1_800_000_000_000,
							dumpAt: null,
							name: "luckperms",
							user: "luckperms",
						},
					],
					engine: "mysql",
				},
			],
			simulated: true,
		});
		expect(await codeOf(manager.create(mysqlDatabase))).toBe("already_exists");

		await manager.setPassword({
			engine: "mysql",
			name: "luckperms",
			password: NEW_PASSWORD,
		});
		expect(
			(await driver.read()).engines.mysql?.databases.luckperms?.passwordVersion
		).toBe(2);

		for (const file of await readdir(dirs.rootDir)) {
			const path = join(dirs.rootDir, file);
			if ((await stat(path)).isFile()) {
				const text = await readFile(path, "utf8");
				expect(text).not.toContain(PASSWORD);
				expect(text).not.toContain(NEW_PASSWORD);
			}
		}

		expect(
			await manager.delete({ engine: "mysql", name: "luckperms" })
		).toEqual({ engineRemoved: true, ok: true, simulated: true });
		expect((await driver.read()).engines).toEqual({});
		expect((await manager.list()).engines).toEqual([]);
		expect(
			await codeOf(
				manager.setPassword({
					engine: "mysql",
					name: "luckperms",
					password: PASSWORD,
				})
			)
		).toBe("not_found");
	});

	test("the limit of databases per engine is enforced on the agent too", async () => {
		const { manager } = simulatedManager();
		const limited = new DatabaseManager({
			driver: new SimulatedDatabaseDriver({ rootDir: dirs.rootDir }),
			files: ownedDumpFiles(dirs.dataDir, () => null),
			limits: {
				engines: {
					mysql: { maxDatabases: 1, memoryMb: 384 },
					postgres: { maxDatabases: 1, memoryMb: 384 },
					redis: { maxDatabases: 1, memoryMb: 128 },
				},
				outsideAccess: {
					maxAllowListEntries: 1,
					minIpv4PrefixBits: 24,
					minIpv6PrefixBits: 64,
				},
			},
			rootDir: dirs.rootDir,
		});
		await manager.create(mysqlDatabase);
		expect(
			await codeOf(
				limited.create({ ...mysqlDatabase, name: "shop", user: "shop" })
			)
		).toBe("invalid_params");
	});

	test("a dump is written, found again and loaded only when it exists", async () => {
		const { manager } = simulatedManager();
		await manager.create(mysqlDatabase);
		expect(
			await codeOf(manager.loadDump({ engine: "mysql", name: "luckperms" }))
		).toBe("not_found");
		await manager.dumpAll();
		const file = join(dirs.dataDir, dumpPath("mysql", "luckperms"));
		expect(await readFile(file, "utf8")).toContain("luckperms");
		expect(
			(await manager.list()).engines[0]?.databases[0]?.dumpAt
		).toBeGreaterThan(0);
		expect(
			await manager.loadDump({ engine: "mysql", name: "luckperms" })
		).toEqual({ ok: true, simulated: true });
		// Work files never stay behind.
		expect(await readdir(join(dirs.rootDir, "tmp"))).toEqual([]);
	});
});

describe("backups", () => {
	const game = { config: null, isRunning: false } as unknown as GameManager;

	function backupManager(
		beforeArchive: () => Promise<void>,
		events: AgentEvent[]
	) {
		return new BackupManager({
			backupDir: join(dirs.base, "backups"),
			beforeArchive,
			dataDir: dirs.dataDir,
			diskUsage: () =>
				Promise.resolve({
					freeBytes: 1e12,
					totalBytes: 1e12,
					usedBytes: 0,
					usedPct: 0,
				}),
			emit: (event) => events.push(event),
			game,
			reserveVolumeShare: false,
		});
	}

	const settled = (events: AgentEvent[]) =>
		events.some(
			(event) => event.event === "backup" && event.backup.status !== "creating"
		);

	test("every database is dumped into the data folder before the archive is written", async () => {
		const { manager } = simulatedManager();
		await manager.create(mysqlDatabase);
		const events: AgentEvent[] = [];
		const seen: { archives: string[]; statuses: string[] }[] = [];
		const backups = backupManager(async () => {
			await manager.dumpAll();
			seen.push({
				archives: (await readdir(join(dirs.base, "backups"))).filter(
					(name) => !name.endsWith(".json")
				),
				statuses: events.flatMap((event) =>
					event.event === "backup" ? [event.backup.status] : []
				),
			});
		}, events);
		await backups.create("with databases");
		await waitFor(() => settled(events), { timeoutMs: 20_000 });
		// The hook ran once, while the backup was still being created and
		// before any archive file existed, and the dump was already in place.
		expect(seen).toEqual([{ archives: [], statuses: ["creating"] }]);
		expect(
			await readFile(join(dirs.dataDir, dumpPath("mysql", "luckperms")), "utf8")
		).toContain("Simulated dump");
	});

	test("a failed dump fails the backup with its reason and writes no archive", async () => {
		const runner = fakeRunner((call) =>
			call.args.includes("mariadb-dump")
				? { code: 2, stderr: "mariadb-dump: Got error: 2002: Can't connect" }
				: undefined
		);
		const manager = dockerManager(runner);
		await manager.create(mysqlDatabase);
		const events: AgentEvent[] = [];
		const backups = backupManager(() => manager.dumpAll(), events);
		const created = await backups.create("with databases");
		await waitFor(() => settled(events));
		const { backups: listed } = await backups.list();
		expect(listed).toHaveLength(1);
		expect(listed[0]?.id).toBe(created.id);
		expect(listed[0]?.status).toBe("failed");
		expect(listed[0]?.error).toContain(
			"Database dump failed (mysql luckperms)"
		);
		expect(listed[0]?.error).toContain("Can't connect");
		expect(
			(await readdir(join(dirs.base, "backups"))).filter(
				(name) => !name.endsWith(".json")
			)
		).toEqual([]);
		// Nothing half written is left for the next backup to pick up.
		expect(await readdir(dirs.dataDir)).toEqual([]);
	});
});
