import { describe, expect, test } from "bun:test";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { ADVERTISED_FEATURES } from "../src/agent";
import { DATABASE_ENGINE_DEFINITIONS } from "../src/databases/docker-driver";
import { scrubSecrets } from "../src/databases/engine";
import { buildEngineRunArgs } from "../src/databases/engine-run-args";
import { DATABASE_IMAGES } from "../src/databases/images";
import {
	codeOf,
	commandsOf,
	dirs,
	dockerManager,
	fakeRunner,
	mysqlDatabase,
	NEW_PASSWORD,
	PASSWORD,
	PINNED,
	setUpDatabaseDirs,
} from "./databases-fixtures";

setUpDatabaseDirs();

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
		const config = join(dirs.rootDir, "redis", "secrets", "redis.conf");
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
		await writeFile(join(dirs.rootDir, "mysql", "data", "ibdata1"), "data");
		runner.calls.length = 0;
		const result = await manager.delete({ engine: "mysql", name: "luckperms" });
		expect(result).toEqual({ engineRemoved: true, ok: true, simulated: false });
		expect(runner.calls.map((call) => call.args)).toEqual([
			["docker", "rm", "--force", "--volumes", "alchemy-db-mysql"],
		]);
		expect(await readdir(dirs.rootDir)).not.toContain("mysql");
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
