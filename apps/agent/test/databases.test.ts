import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseEngineId } from "@alchemy/shared/databases";
import type { AgentEvent } from "@alchemy/shared/protocol";

import { ADVERTISED_FEATURES } from "../src/agent";
import { BackupManager } from "../src/backups";
import {
	buildEngineRunArgs,
	DATABASE_ENGINE_DEFINITIONS,
	type DatabaseCommandOptions,
	type DatabaseCommandRunner,
	DockerDatabaseDriver,
} from "../src/databases/docker-driver";
import { scrubSecrets } from "../src/databases/engine";
import { DATABASE_IMAGES } from "../src/databases/images";
import {
	DatabaseManager,
	dumpPath,
	ownedDumpFiles,
} from "../src/databases/manager";
import { SimulatedDatabaseDriver } from "../src/databases/simulated-driver";
import { AgentError } from "../src/errors";
import type { GameManager } from "../src/game";
import { tempDir, waitFor } from "./helpers";

const PASSWORD = "Abcdefghijklmnopqrstuvwxyz012345";
const NEW_PASSWORD = "Zyxwvutsrqponmlkjihgfedcba543210";
const DIGEST = `sha256:${"a".repeat(64)}`;
const PINNED: Record<DatabaseEngineId, string> = {
	mysql: `mariadb@${DIGEST}`,
	postgres: `postgres@${DIGEST}`,
	redis: `redis@${DIGEST}`,
};

interface Call {
	args: string[];
	options?: DatabaseCommandOptions;
}

type Answer = Partial<{ code: number; stderr: string; stdout: string }>;

/**
 * A command runner that records every call. By default no container and
 * no network exist yet, the image is cached, the host rule is in place and
 * every other command succeeds.
 */
function fakeRunner(override?: (call: Call) => Answer | undefined) {
	const calls: Call[] = [];
	const run: DatabaseCommandRunner = (args, options) => {
		const call = { args, options };
		calls.push(call);
		const custom = override?.(call);
		if (custom) {
			return Promise.resolve({ code: 0, stderr: "", stdout: "", ...custom });
		}
		const [binary, first, second] = args;
		const missing =
			binary === "docker" &&
			((first === "inspect" && args.includes("container")) ||
				(first === "network" && second === "inspect"));
		return Promise.resolve({ code: missing ? 1 : 0, stderr: "", stdout: "" });
	};
	return { calls, run };
}

const commandsOf = (calls: Call[]) =>
	calls.map((call) => call.args.slice(0, 3).join(" "));

let base = "";
let dataDir = "";
let rootDir = "";
let cleanup: () => Promise<void> = async () => undefined;

beforeEach(async () => {
	const t = await tempDir("agent-databases-");
	({ cleanup } = t);
	base = t.dir;
	dataDir = join(base, "data");
	rootDir = join(base, "databases");
	await mkdir(dataDir);
});
afterEach(async () => {
	await cleanup();
});

function dockerManager(
	runner: ReturnType<typeof fakeRunner>,
	images: Record<DatabaseEngineId, string> = PINNED
) {
	return new DatabaseManager({
		driver: new DockerDatabaseDriver({
			healthDelayMs: 0,
			images,
			rootDir,
			run: runner.run,
			sleep: () => Promise.resolve(),
		}),
		files: ownedDumpFiles(dataDir, () => null),
		now: () => 1_800_000_000_000,
		rootDir,
	});
}

function simulatedManager() {
	const driver = new SimulatedDatabaseDriver({
		now: () => 1_800_000_000_000,
		rootDir,
	});
	const manager = new DatabaseManager({
		driver,
		files: ownedDumpFiles(dataDir, () => null),
		now: () => 1_800_000_000_000,
		rootDir,
	});
	return { driver, manager };
}

const mysqlDatabase = {
	engine: "mysql" as const,
	memoryMb: 384,
	name: "luckperms",
	password: PASSWORD,
	user: "luckperms",
};

async function codeOf(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
		return "resolved";
	} catch (error) {
		return error instanceof AgentError ? error.code : "other";
	}
}

describe("engine commands", () => {
	test("the agent announces the databases feature", () => {
		expect(ADVERTISED_FEATURES).toContain("databases");
	});

	test("a first MySQL database starts the engine on the internal network without a published port", async () => {
		const runner = fakeRunner();
		const result = await dockerManager(runner).create(mysqlDatabase);
		expect(result).toEqual({ ok: true, simulated: false });

		const run = runner.calls.find((call) => call.args[1] === "run");
		expect(run).toBeDefined();
		const runArgs = run?.args ?? [];
		expect(runArgs).toContain("alchemy-db-mysql");
		expect(runArgs[runArgs.indexOf("--network") + 1]).toBe("alchemy-db");
		expect(runArgs.filter((arg) => arg === "--network")).toHaveLength(1);
		expect(runArgs).not.toContain("--publish");
		expect(runArgs).not.toContain("-p");
		expect(runArgs[runArgs.indexOf("--cap-drop") + 1]).toBe("ALL");
		expect(runArgs).toContain("no-new-privileges:true");
		expect(runArgs[runArgs.indexOf("--memory") + 1]).toBe("384m");
		expect(runArgs).toContain(PINNED.mysql);
		expect(runArgs).toContain("MARIADB_ROOT_HOST=localhost");
		expect(runArgs).toContain(
			"MARIADB_ROOT_PASSWORD_FILE=/run/secrets/alchemy/admin-password"
		);

		// The network is internal and guarded by the host rule before the run.
		const order = commandsOf(runner.calls);
		const networkCreate = order.indexOf("docker network create");
		const hostRule = runner.calls.findIndex(
			(call) => call.args[0] === "iptables" && call.args.includes("-C")
		);
		const runIndex = runner.calls.findIndex((call) => call.args[1] === "run");
		expect(runner.calls[networkCreate]?.args).toContain("--internal");
		expect(networkCreate).toBeGreaterThan(-1);
		expect(hostRule).toBeGreaterThan(networkCreate);
		expect(runIndex).toBeGreaterThan(hostRule);
		expect(runner.calls[hostRule]?.args).toEqual([
			"iptables",
			"-w",
			"-C",
			"INPUT",
			"-i",
			"alchemy-db0",
			"-j",
			"ALCHEMY-HOST",
		]);
		// The game container joins the database network afterwards.
		expect(runner.calls.at(-1)?.args).toEqual([
			"docker",
			"network",
			"connect",
			"alchemy-db",
			"alchemy-game",
		]);
	});

	test("the password travels on standard input, never in an argument", async () => {
		const runner = fakeRunner();
		await dockerManager(runner).create(mysqlDatabase);
		for (const call of runner.calls) {
			expect(Array.isArray(call.args)).toBe(true);
			for (const arg of call.args) {
				expect(typeof arg).toBe("string");
				expect(arg).not.toContain(PASSWORD);
			}
		}
		const create = runner.calls.find((call) =>
			call.options?.stdin?.includes("CREATE DATABASE")
		);
		expect(create?.args).toEqual([
			"docker",
			"exec",
			"--interactive",
			"alchemy-db-mysql",
			"mariadb",
			"--defaults-extra-file=/run/secrets/alchemy/admin.cnf",
			"--batch",
			"--skip-column-names",
		]);
		expect(create?.options?.stdin).toBe(
			[
				"CREATE DATABASE `luckperms` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;",
				`CREATE USER 'luckperms'@'%' IDENTIFIED BY '${PASSWORD}';`,
				"GRANT ALL PRIVILEGES ON `luckperms`.* TO 'luckperms'@'%';",
				"",
			].join("\n")
		);
	});

	test("an underscore in a name is not a wildcard in the grant", () => {
		const [step] = DATABASE_ENGINE_DEFINITIONS.mysql.createDatabase(
			{ name: "sm_admins", password: PASSWORD, user: "sm_admins" },
			{ memoryMb: 384 }
		);
		expect(step?.kind === "exec" ? step.stdin : "").toContain(
			"GRANT ALL PRIVILEGES ON `sm\\_admins`.* TO 'sm_admins'@'%';"
		);
	});

	test("hostile names and passwords are refused before any command runs", async () => {
		const runner = fakeRunner();
		const manager = dockerManager(runner);
		for (const name of [
			"x`; DROP DATABASE mysql; --",
			"a b",
			"../etc",
			"lp'--",
			'lp"x',
			"lp\nx",
			"$(reboot)",
			"root",
			"mysql",
			"pg_catalog",
			"",
		]) {
			expect(await codeOf(manager.create({ ...mysqlDatabase, name }))).toBe(
				"invalid_params"
			);
			expect(await codeOf(manager.delete({ engine: "mysql", name }))).toBe(
				"invalid_params"
			);
			expect(await codeOf(manager.loadDump({ engine: "mysql", name }))).toBe(
				"invalid_params"
			);
			expect(
				await codeOf(
					manager.setPassword({ engine: "mysql", name, password: PASSWORD })
				)
			).toBe("invalid_params");
		}
		// The user must be the one the rules give this database.
		expect(
			await codeOf(manager.create({ ...mysqlDatabase, user: "root" }))
		).toBe("invalid_params");
		for (const password of [`${PASSWORD}'`, "short", `${PASSWORD}\\`, ""]) {
			expect(await codeOf(manager.create({ ...mysqlDatabase, password }))).toBe(
				"invalid_params"
			);
		}
		expect(runner.calls).toEqual([]);
	});

	test("each engine refuses a name it would have to quote, on its own", () => {
		const hostile = { name: "x`\"';--", password: PASSWORD, user: "x" };
		for (const engine of ["mysql", "postgres"] as const) {
			const definition = DATABASE_ENGINE_DEFINITIONS[engine];
			expect(() =>
				definition.createDatabase(hostile, { memoryMb: 384 })
			).toThrow();
			expect(() => definition.dropDatabase(hostile)).toThrow();
			expect(() => definition.dump(hostile, "/tmp/x")).toThrow();
			expect(() => definition.restore(hostile, "/tmp/x", PASSWORD)).toThrow();
		}
	});

	test("an engine whose image is not pinned by digest never starts", async () => {
		const runner = fakeRunner();
		const manager = dockerManager(runner, DATABASE_IMAGES);
		expect(await codeOf(manager.create(mysqlDatabase))).toBe("unsupported");
		expect(runner.calls).toEqual([]);
		expect((await manager.list()).engines).toEqual([]);
	});

	test("the engine does not start when the host rule cannot be installed", async () => {
		const runner = fakeRunner((call) =>
			call.args[0] === "iptables" ? { code: 1, stderr: "no chain" } : undefined
		);
		const manager = dockerManager(runner);
		expect(await codeOf(manager.create(mysqlDatabase))).toBe("internal");
		expect(runner.calls.some((call) => call.args[1] === "run")).toBe(false);
		expect((await manager.list()).engines).toEqual([]);
	});

	test("an engine error that quotes the statement is returned without the password", async () => {
		const runner = fakeRunner((call) =>
			call.options?.stdin?.includes("CREATE USER")
				? {
						code: 1,
						stderr: `ERROR 1064 (42000) at line 2: near 'IDENTIFIED BY '${PASSWORD}''`,
					}
				: undefined
		);
		let message = "";
		try {
			await dockerManager(runner).create(mysqlDatabase);
		} catch (error) {
			message = error instanceof Error ? error.message : String(error);
		}
		expect(message).toContain("create database failed");
		expect(message).toContain("[REDACTED]");
		expect(message).not.toContain(PASSWORD);
		expect(scrubSecrets(`a ${PASSWORD} b`, [PASSWORD])).toBe("a [REDACTED] b");
	});

	test("PostgreSQL gets its own role per database and keeps passwords out of its log", async () => {
		const runner = fakeRunner();
		await dockerManager(runner).create({
			...mysqlDatabase,
			engine: "postgres",
			name: "stats",
			user: "stats",
		});
		const create = runner.calls.find((call) =>
			call.options?.stdin?.includes("CREATE ROLE")
		);
		expect(create?.args.slice(0, 5)).toEqual([
			"docker",
			"exec",
			"--interactive",
			"alchemy-db-postgres",
			"psql",
		]);
		expect(create?.options?.stdin).toBe(
			[
				"SET log_statement = 'none';",
				"SET log_min_error_statement = 'panic';",
				`CREATE ROLE "stats" LOGIN PASSWORD '${PASSWORD}';`,
				'CREATE DATABASE "stats" OWNER "stats";',
				'REVOKE ALL ON DATABASE "stats" FROM PUBLIC;',
				"",
			].join("\n")
		);
		for (const call of runner.calls) {
			expect(call.args.join(" ")).not.toContain(PASSWORD);
		}
	});

	test("Redis keeps its password in a config file and restarts on a new one", async () => {
		const runner = fakeRunner();
		const manager = dockerManager(runner);
		await manager.create({
			engine: "redis",
			memoryMb: 128,
			name: "redis",
			password: PASSWORD,
			user: "default",
		});
		const run = runner.calls.find((call) => call.args[1] === "run");
		expect(run?.args.slice(-2)).toEqual([
			"redis-server",
			"/run/secrets/alchemy/redis.conf",
		]);
		const config = join(rootDir, "redis", "secrets", "redis.conf");
		expect(await readFile(config, "utf8")).toContain(`requirepass ${PASSWORD}`);

		runner.calls.length = 0;
		await manager.setPassword({
			engine: "redis",
			name: "redis",
			password: NEW_PASSWORD,
		});
		const text = await readFile(config, "utf8");
		expect(text).toContain(`requirepass ${NEW_PASSWORD}`);
		expect(text).not.toContain(PASSWORD);
		expect(commandsOf(runner.calls).slice(0, 2)).toEqual([
			"docker stop -t",
			"docker start alchemy-db-redis",
		]);
		for (const call of runner.calls) {
			expect(call.args.join(" ")).not.toContain(NEW_PASSWORD);
		}
		// Only Redis is one fixed instance.
		expect(
			await codeOf(
				manager.create({
					engine: "redis",
					memoryMb: 128,
					name: "cache",
					password: PASSWORD,
					user: "default",
				})
			)
		).toBe("invalid_params");
	});

	test("the run arguments of every engine keep it off the internet and the game network", () => {
		for (const engine of ["mysql", "postgres", "redis"] as const) {
			const args = buildEngineRunArgs(DATABASE_ENGINE_DEFINITIONS[engine], {
				dataDir: "/mnt/gamevol/databases/x/data",
				image: PINNED[engine],
				memoryMb: 256,
				secretsDir: "/mnt/gamevol/databases/x/secrets",
			});
			expect(args).not.toContain("--publish");
			expect(args).not.toContain("--privileged");
			expect(args).not.toContain("alchemy");
			expect(args).toContain(
				"/mnt/gamevol/databases/x/secrets:/run/secrets/alchemy:ro"
			);
			for (const arg of args) {
				expect(arg.startsWith("--network=")).toBe(false);
			}
		}
	});
});

describe("deleting", () => {
	test("deleting one of two databases drops it and keeps the engine", async () => {
		const runner = fakeRunner();
		const manager = dockerManager(runner);
		await manager.create(mysqlDatabase);
		await manager.create({ ...mysqlDatabase, name: "shop", user: "shop" });
		runner.calls.length = 0;
		const result = await manager.delete({ engine: "mysql", name: "shop" });
		expect(result.engineRemoved).toBe(false);
		expect(runner.calls).toHaveLength(1);
		expect(runner.calls[0]?.options?.stdin).toBe(
			"DROP DATABASE IF EXISTS `shop`;\nDROP USER IF EXISTS 'shop'@'%';\n"
		);
		expect(
			(await manager.list()).engines[0]?.databases.map((d) => d.name)
		).toEqual(["luckperms"]);
	});

	test("deleting the last database removes the container and its data folder", async () => {
		const runner = fakeRunner();
		const manager = dockerManager(runner);
		await manager.create(mysqlDatabase);
		await writeFile(join(rootDir, "mysql", "data", "ibdata1"), "data");
		runner.calls.length = 0;
		const result = await manager.delete({ engine: "mysql", name: "luckperms" });
		expect(result).toEqual({ engineRemoved: true, ok: true, simulated: false });
		expect(runner.calls.map((call) => call.args)).toEqual([
			["docker", "rm", "--force", "--volumes", "alchemy-db-mysql"],
		]);
		expect(await readdir(rootDir)).not.toContain("mysql");
		expect((await manager.list()).engines).toEqual([]);
		expect(
			await codeOf(manager.delete({ engine: "mysql", name: "luckperms" }))
		).toBe("not_found");
	});

	test("a create that fails half way leaves no engine and no record behind", async () => {
		const runner = fakeRunner((call) =>
			call.options?.stdin?.includes("CREATE DATABASE")
				? { code: 1, stderr: "ERROR 1006: Can't create database" }
				: undefined
		);
		const manager = dockerManager(runner);
		expect(await codeOf(manager.create(mysqlDatabase))).toBe("internal");
		expect(runner.calls.some((call) => call.args[1] === "rm")).toBe(true);
		expect((await manager.list()).engines).toEqual([]);
	});
});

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

		for (const file of await readdir(rootDir)) {
			const path = join(rootDir, file);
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
			driver: new SimulatedDatabaseDriver({ rootDir }),
			files: ownedDumpFiles(dataDir, () => null),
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
			rootDir,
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
		const file = join(dataDir, dumpPath("mysql", "luckperms"));
		expect(await readFile(file, "utf8")).toContain("luckperms");
		expect(
			(await manager.list()).engines[0]?.databases[0]?.dumpAt
		).toBeGreaterThan(0);
		expect(
			await manager.loadDump({ engine: "mysql", name: "luckperms" })
		).toEqual({ ok: true, simulated: true });
		// Work files never stay behind.
		expect(await readdir(join(rootDir, "tmp"))).toEqual([]);
	});
});

describe("backups", () => {
	const game = { config: null, isRunning: false } as unknown as GameManager;

	function backupManager(
		beforeArchive: () => Promise<void>,
		events: AgentEvent[]
	) {
		return new BackupManager({
			backupDir: join(base, "backups"),
			beforeArchive,
			dataDir,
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
				archives: (await readdir(join(base, "backups"))).filter(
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
			await readFile(join(dataDir, dumpPath("mysql", "luckperms")), "utf8")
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
			(await readdir(join(base, "backups"))).filter(
				(name) => !name.endsWith(".json")
			)
		).toEqual([]);
		// Nothing half written is left for the next backup to pick up.
		expect(await readdir(dataDir)).toEqual([]);
	});
});
