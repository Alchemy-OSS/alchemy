import { describe, expect, test } from "bun:test";
import { DatabaseCreateParamsSchema } from "./database-rpc";
import { databaseConnection, databaseSnippets } from "./database-snippets";
import {
	CreateDatabaseInputSchema,
	checkAllowList,
	checkAllowListEntry,
	DATABASE_ENGINE_INFO,
	DATABASE_ENGINES,
	DatabaseDtoSchema,
	DatabaseResponseSchema,
	DatabaseSecretResponseSchema,
	DatabasesResponseSchema,
	databaseLimits,
	databaseNameProblem,
	databaseUserFor,
	isValidDatabaseTarget,
	SECRET_FIELDS,
} from "./databases";
import { RPC_METHOD_FEATURES, RpcMethods } from "./protocol";

const PASSWORD = "Abcdefghijklmnopqrstuvwxyz012345";

describe("database names", () => {
	test("accepts lower case letters, digits and underscores", () => {
		for (const name of ["luckperms", "sm_admins", "db1", "a".repeat(32)]) {
			expect(databaseNameProblem(name)).toBeNull();
		}
	});

	test("refuses names that are too short or too long", () => {
		expect(databaseNameProblem("ab")).toBe("too_short");
		expect(databaseNameProblem("")).toBe("too_short");
		expect(databaseNameProblem("a".repeat(33))).toBe("too_long");
	});

	test("refuses anything that could end a quoted name or start a comment", () => {
		for (const name of [
			"Upper",
			"1abc",
			"_abc",
			"my-db",
			"my db",
			"db`x",
			'db"x',
			"db'x",
			"db;drop",
			"db\nx",
			"db/x",
			"dbé",
			"db$x",
		]) {
			expect(databaseNameProblem(name)).toBe("invalid_characters");
		}
	});

	test("refuses names an engine or the platform uses itself", () => {
		for (const name of [
			"mysql",
			"information_schema",
			"performance_schema",
			"sys",
			"postgres",
			"template0",
			"template1",
			"root",
			"redis",
			"healthcheck",
			"pg_catalog",
			"pg_anything",
			"alchemy",
			"alchemy_restore",
		]) {
			expect(databaseNameProblem(name)).toBe("reserved");
		}
	});

	test("Redis takes its one fixed name and nothing else", () => {
		expect(isValidDatabaseTarget("redis", "redis")).toBe(true);
		expect(isValidDatabaseTarget("redis", "cache")).toBe(false);
		expect(isValidDatabaseTarget("mysql", "redis")).toBe(false);
		expect(isValidDatabaseTarget("mysql", "luckperms")).toBe(true);
		expect(databaseUserFor("redis", "redis")).toBe("default");
		expect(databaseUserFor("postgres", "luckperms")).toBe("luckperms");
	});

	test("the create input needs a valid name except for Redis", () => {
		expect(
			CreateDatabaseInputSchema.safeParse({ engine: "mysql", name: "lp" })
				.success
		).toBe(false);
		expect(
			CreateDatabaseInputSchema.safeParse({ engine: "mysql" }).success
		).toBe(false);
		expect(
			CreateDatabaseInputSchema.safeParse({ engine: "postgres", name: "root" })
				.success
		).toBe(false);
		expect(
			CreateDatabaseInputSchema.safeParse({ engine: "redis" }).success
		).toBe(true);
		expect(
			CreateDatabaseInputSchema.safeParse({ engine: "sqlite", name: "abc" })
				.success
		).toBe(false);
	});
});

describe("outside access allow-list", () => {
	const limits = databaseLimits().outsideAccess;

	test("accepts single addresses and narrow ranges", () => {
		expect(checkAllowListEntry("203.0.113.7", limits)).toEqual({
			ok: true,
			value: "203.0.113.7",
		});
		expect(checkAllowListEntry(" 203.0.113.0/24 ", limits)).toEqual({
			ok: true,
			value: "203.0.113.0/24",
		});
		expect(checkAllowListEntry("2001:DB8::1", limits)).toEqual({
			ok: true,
			value: "2001:db8::1",
		});
		expect(checkAllowListEntry("2001:db8::/64", limits).ok).toBe(true);
	});

	test("refuses the whole internet and ranges wider than the limit", () => {
		for (const entry of [
			"0.0.0.0/0",
			"::/0",
			"10.0.0.0/8",
			"203.0.113.0/23",
			"2001:db8::/63",
			"2000::/3",
		]) {
			expect(checkAllowListEntry(entry, limits)).toEqual({
				ok: false,
				reason: "too_wide",
			});
		}
	});

	test("refuses what is not an address or a range", () => {
		for (const entry of [
			"",
			"example.com",
			"203.0.113.7/33",
			"2001:db8::/129",
			"203.0.113.7/",
			"203.0.113.7/-1",
			"203.0.113.7/2e1",
			"999.1.1.1",
			"203.0.113.7,198.51.100.1",
		]) {
			expect(checkAllowListEntry(entry, limits)).toEqual({
				ok: false,
				reason: "invalid",
			});
		}
	});

	test("a list is deduplicated and capped", () => {
		expect(
			checkAllowList(["203.0.113.7", "203.0.113.7 ", "2001:db8::1"], limits)
		).toEqual({ allowList: ["203.0.113.7", "2001:db8::1"], ok: true });
		const many = Array.from(
			{ length: limits.maxAllowListEntries + 1 },
			(_, index) => `203.0.113.${index + 1}`
		);
		expect(checkAllowList(many, limits)).toEqual({
			entry: "",
			ok: false,
			reason: "too_many",
		});
		expect(checkAllowList(["203.0.113.7", "0.0.0.0/0"], limits)).toEqual({
			entry: "0.0.0.0/0",
			ok: false,
			reason: "too_wide",
		});
	});
});

describe("connection details and snippets", () => {
	test("MySQL details point at the engine container on its normal port", () => {
		const connection = databaseConnection({
			engine: "mysql",
			name: "luckperms",
			user: "luckperms",
		});
		expect(connection).toEqual({
			database: "luckperms",
			engine: "mysql",
			host: "alchemy-db-mysql",
			jdbcUrl: "jdbc:mysql://alchemy-db-mysql:3306/luckperms",
			port: 3306,
			user: "luckperms",
		});
		expect(JSON.stringify(connection)).not.toContain("password");
	});

	test("the LuckPerms block follows the plugin's config.yml", () => {
		const connection = databaseConnection({
			engine: "mysql",
			name: "luckperms",
			user: "luckperms",
		});
		const luckPerms = databaseSnippets(connection, PASSWORD).find(
			(snippet) => snippet.id === "luckperms"
		);
		expect(luckPerms?.file).toBe("plugins/LuckPerms/config.yml");
		expect(luckPerms?.text).toBe(
			[
				"storage-method: MariaDB",
				"data:",
				"  address: alchemy-db-mysql:3306",
				"  database: luckperms",
				"  username: luckperms",
				`  password: '${PASSWORD}'`,
				"",
			].join("\n")
		);
	});

	test("the SourceMod entry follows databases.cfg and is MySQL only", () => {
		const mysql = databaseSnippets(
			databaseConnection({ engine: "mysql", name: "sm_admins", user: "sm" }),
			PASSWORD
		).find((snippet) => snippet.id === "sourcemod");
		expect(mysql?.text).toContain('"driver"\t\t\t"mysql"');
		expect(mysql?.text).toContain('"host"\t\t\t\t"alchemy-db-mysql"');
		expect(mysql?.text).toContain('"database"\t\t\t"sm_admins"');
		expect(mysql?.text).toContain(`"pass"\t\t\t\t"${PASSWORD}"`);
		expect(mysql?.text).toContain('"port"\t\t\t\t"3306"');
		const postgres = databaseSnippets(
			databaseConnection({ engine: "postgres", name: "stats", user: "stats" }),
			PASSWORD
		);
		expect(postgres.map((snippet) => snippet.id)).toEqual([
			"luckperms",
			"connection-url",
		]);
		expect(postgres[0]?.text).toContain("storage-method: PostgreSQL");
		expect(postgres[0]?.text).toContain("address: alchemy-db-postgres:5432");
	});

	test("Redis gets a connection URL with the built-in user", () => {
		const connection = databaseConnection({
			engine: "redis",
			name: "redis",
			user: "default",
		});
		expect(connection.jdbcUrl).toBeNull();
		expect(databaseSnippets(connection, PASSWORD)).toEqual([
			{
				file: null,
				id: "connection-url",
				label: "Connection URL",
				text: `redis://default:${PASSWORD}@alchemy-db-redis:6379/0`,
			},
		]);
	});
});

describe("secrets in the contract", () => {
	const database = {
		createdAt: "2026-11-30T10:00:00.000Z",
		engine: "mysql",
		host: "alchemy-db-mysql",
		id: "db1",
		name: "luckperms",
		outsideAccess: { allowList: [], enabled: false },
		port: 3306,
		user: "luckperms",
	};

	test("only the create and rotate answer has a secret field", () => {
		for (const field of SECRET_FIELDS) {
			expect(Object.keys(DatabaseSecretResponseSchema.shape)).toContain(field);
			expect(Object.keys(DatabaseDtoSchema.shape)).not.toContain(field);
			expect(Object.keys(DatabaseResponseSchema.shape)).not.toContain(field);
			expect(Object.keys(DatabasesResponseSchema.shape)).not.toContain(field);
		}
	});

	test("a password slipped into a database entry is dropped on parse", () => {
		const parsed = DatabaseDtoSchema.parse({ ...database, password: PASSWORD });
		expect(JSON.stringify(parsed)).not.toContain(PASSWORD);
		const listed = DatabasesResponseSchema.parse({
			asleep: false,
			databases: [{ ...database, password: PASSWORD }],
			engines: [],
			outsideAccessAvailable: false,
			password: PASSWORD,
			simulated: true,
		});
		expect(JSON.stringify(listed)).not.toContain(PASSWORD);
	});
});

describe("agent RPC contract", () => {
	test("every database method is gated by the databases feature", () => {
		const methods = Object.keys(RpcMethods).filter((method) =>
			method.startsWith("database.")
		);
		expect(methods.sort()).toEqual([
			"database.create",
			"database.delete",
			"database.list",
			"database.loadDump",
			"database.setPassword",
		]);
		for (const method of methods) {
			expect(
				(RPC_METHOD_FEATURES as Record<string, string | undefined>)[method]
			).toBe("databases");
		}
	});

	test("a password that could break out of a quoted value is refused", () => {
		const base = {
			engine: "mysql",
			memoryMb: 256,
			name: "luckperms",
			user: "luckperms",
		};
		expect(
			DatabaseCreateParamsSchema.safeParse({ ...base, password: PASSWORD })
				.success
		).toBe(true);
		for (const password of [
			"short",
			`${PASSWORD}'`,
			`${PASSWORD}"`,
			`${PASSWORD}\\`,
			`${PASSWORD}\n`,
			`${PASSWORD} x`,
			`${PASSWORD};`,
		]) {
			expect(
				DatabaseCreateParamsSchema.safeParse({ ...base, password }).success
			).toBe(false);
		}
	});

	test("every engine has an add-on id, a host and a port of its own", () => {
		const hosts = new Set<string>();
		const ports = new Set<number>();
		const ids = new Set<string>();
		for (const engine of DATABASE_ENGINES) {
			const info = DATABASE_ENGINE_INFO[engine];
			hosts.add(info.host);
			ports.add(info.port);
			ids.add(info.addonId);
			expect(databaseLimits().engines[engine].maxDatabases).toBeGreaterThan(0);
		}
		expect(hosts.size).toBe(DATABASE_ENGINES.length);
		expect(ports.size).toBe(DATABASE_ENGINES.length);
		expect([...ids].sort()).toEqual([
			"database-mysql",
			"database-postgres",
			"database-redis",
		]);
	});
});
