import { z } from "zod";

/**
 * Databases add-on: a MySQL (MariaDB), PostgreSQL or Redis database that
 * runs beside the game on the server's own VM, for plugins such as
 * LuckPerms, SourceMod and Oxide.
 *
 * The engine is a second container the agent starts on a private Docker
 * network ({@link DATABASE_NETWORK_NAME}) that only the game container
 * joins. Nothing is published on the VM's public address. A password is
 * returned once, by the call that created or rotated it, and is never
 * stored by the control plane.
 */

export const DATABASE_ENGINES = ["mysql", "postgres", "redis"] as const;
export const DatabaseEngineSchema = z.enum(DATABASE_ENGINES);
export type DatabaseEngineId = z.infer<typeof DatabaseEngineSchema>;

/** Catalog ids of the add-ons (fixed: billing meters filter on them). */
export const DATABASE_MYSQL_ADDON_ID = "database-mysql";
export const DATABASE_POSTGRES_ADDON_ID = "database-postgres";
export const DATABASE_REDIS_ADDON_ID = "database-redis";

/**
 * Internal Docker network of the engine containers. It has no route to
 * the internet in either direction; the game container is connected to it
 * as a second network. The game network itself (`alchemy`) cannot be used:
 * containers on it cannot talk to each other.
 */
export const DATABASE_NETWORK_NAME = "alchemy-db";
/** Linux interface name of the {@link DATABASE_NETWORK_NAME} bridge. */
export const DATABASE_NETWORK_BRIDGE_INTERFACE = "alchemy-db0";

export interface DatabaseEngineInfo {
	/** Catalog id of the add-on that sells this engine. */
	addonId: string;
	/** Container name, and the host name the game uses to reach the engine. */
	host: string;
	/** Name shown in the panel. */
	label: string;
	/** False for Redis: one instance with one password, no named databases. */
	namedDatabases: boolean;
	/** The engine's normal port, reachable from the game container only. */
	port: number;
}

export const DATABASE_ENGINE_INFO: Record<
	DatabaseEngineId,
	DatabaseEngineInfo
> = {
	mysql: {
		addonId: DATABASE_MYSQL_ADDON_ID,
		host: "alchemy-db-mysql",
		label: "MySQL (MariaDB)",
		namedDatabases: true,
		port: 3306,
	},
	postgres: {
		addonId: DATABASE_POSTGRES_ADDON_ID,
		host: "alchemy-db-postgres",
		label: "PostgreSQL",
		namedDatabases: true,
		port: 5432,
	},
	redis: {
		addonId: DATABASE_REDIS_ADDON_ID,
		host: "alchemy-db-redis",
		label: "Redis",
		namedDatabases: false,
		port: 6379,
	},
};

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

export interface DatabaseEngineLimits {
	/** Databases one server may hold on this engine. */
	maxDatabases: number;
	/** Memory limit of the engine container, taken from the server's RAM. */
	memoryMb: number;
}

export interface DatabaseLimits {
	engines: Record<DatabaseEngineId, DatabaseEngineLimits>;
	outsideAccess: {
		/** Addresses or ranges one engine's allow-list may hold. */
		maxAllowListEntries: number;
		/** Narrowest IPv4 prefix accepted (a /24 is 256 addresses). */
		minIpv4PrefixBits: number;
		/** Narrowest IPv6 prefix accepted. */
		minIpv6PrefixBits: number;
	};
}

/**
 * Limits of the databases add-ons. Every number marked PLACEHOLDER is the
 * owner's to decide and moves to `addon-prices.ts` (`ADDON_PRICES`) when
 * this branch is stacked on the add-ons catalog; nothing else holds them.
 */
export function databaseLimits(): DatabaseLimits {
	return {
		engines: {
			mysql: {
				maxDatabases: 5, // PLACEHOLDER: owner decides, moves to addon-prices.ts
				memoryMb: 384, // PLACEHOLDER: owner decides, moves to addon-prices.ts
			},
			postgres: {
				maxDatabases: 5, // PLACEHOLDER: owner decides, moves to addon-prices.ts
				memoryMb: 384, // PLACEHOLDER: owner decides, moves to addon-prices.ts
			},
			redis: {
				// Not a placeholder: Redis is one instance with one password.
				maxDatabases: 1,
				memoryMb: 128, // PLACEHOLDER: owner decides, moves to addon-prices.ts
			},
		},
		outsideAccess: {
			maxAllowListEntries: 10, // PLACEHOLDER: owner decides, moves to addon-prices.ts
			minIpv4PrefixBits: 24, // PLACEHOLDER: owner decides, moves to addon-prices.ts
			minIpv6PrefixBits: 64, // PLACEHOLDER: owner decides, moves to addon-prices.ts
		},
	};
}

// ---------------------------------------------------------------------------
// Names and passwords
// ---------------------------------------------------------------------------

export const DATABASE_NAME_MIN_CHARS = 3;
export const DATABASE_NAME_MAX_CHARS = 32;
/** Lower case letters, digits and underscore, starting with a letter. */
export const DATABASE_NAME_PATTERN = /^[a-z][a-z0-9_]*$/;

/**
 * Names an engine or the platform uses itself. A database's user has the
 * same name as the database, so account names are reserved here too.
 */
export const RESERVED_DATABASE_NAMES: readonly string[] = [
	"admin",
	"default",
	"healthcheck",
	"information_schema",
	"mariadb",
	"mysql",
	"performance_schema",
	"postgres",
	"public",
	"redis",
	"replication",
	"root",
	"sys",
	"template0",
	"template1",
	"test",
];
/** Reserved prefixes: PostgreSQL system names and the platform's own. */
export const RESERVED_DATABASE_PREFIXES: readonly string[] = ["pg_", "alchemy"];

/** Name of the single Redis instance of a server. */
export const REDIS_DATABASE_NAME = "redis";
/** Redis has no named users here: the built-in user with a password. */
export const REDIS_DATABASE_USER = "default";

export type DatabaseNameProblem =
	| "too_short"
	| "too_long"
	| "invalid_characters"
	| "reserved";

/** Why `name` cannot be a database (and user) name, or null when it can. */
export function databaseNameProblem(name: string): DatabaseNameProblem | null {
	if (name.length < DATABASE_NAME_MIN_CHARS) {
		return "too_short";
	}
	if (name.length > DATABASE_NAME_MAX_CHARS) {
		return "too_long";
	}
	if (!DATABASE_NAME_PATTERN.test(name)) {
		return "invalid_characters";
	}
	if (
		RESERVED_DATABASE_NAMES.includes(name) ||
		RESERVED_DATABASE_PREFIXES.some((prefix) => name.startsWith(prefix))
	) {
		return "reserved";
	}
	return null;
}

const NAME_PROBLEM_MESSAGES: Record<DatabaseNameProblem, string> = {
	invalid_characters:
		"Use lower case letters, digits and underscores, starting with a letter",
	reserved: "This name is reserved",
	too_long: `Use at most ${DATABASE_NAME_MAX_CHARS} characters`,
	too_short: `Use at least ${DATABASE_NAME_MIN_CHARS} characters`,
};

/** A sentence for the panel about a name problem. */
export function databaseNameProblemMessage(
	problem: DatabaseNameProblem
): string {
	return NAME_PROBLEM_MESSAGES[problem];
}

export function isValidDatabaseName(name: string): boolean {
	return databaseNameProblem(name) === null;
}

/**
 * Whether `name` may be used on `engine`: a valid name on MySQL and
 * PostgreSQL, exactly {@link REDIS_DATABASE_NAME} on Redis.
 */
export function isValidDatabaseTarget(
	engine: DatabaseEngineId,
	name: string
): boolean {
	return DATABASE_ENGINE_INFO[engine].namedDatabases
		? isValidDatabaseName(name)
		: name === REDIS_DATABASE_NAME;
}

/** The user of a database: its own name (Redis: the built-in user). */
export function databaseUserFor(
	engine: DatabaseEngineId,
	name: string
): string {
	return DATABASE_ENGINE_INFO[engine].namedDatabases
		? name
		: REDIS_DATABASE_USER;
}

export const DatabaseNameSchema = z.string().superRefine((name, ctx) => {
	const problem = databaseNameProblem(name);
	if (problem) {
		ctx.addIssue({
			code: "custom",
			message: databaseNameProblemMessage(problem),
		});
	}
});

/** Random bytes behind a generated password (base64url: 32 characters). */
export const DATABASE_PASSWORD_BYTES = 24;
/**
 * Shape of a generated password. Only URL safe base64 characters, so it
 * never needs quoting in SQL, YAML, a config file or a URL.
 */
export const DATABASE_PASSWORD_PATTERN = /^[A-Za-z0-9_-]{24,128}$/;
export const DatabasePasswordSchema = z
	.string()
	.regex(DATABASE_PASSWORD_PATTERN);

// ---------------------------------------------------------------------------
// Outside access allow-list
// ---------------------------------------------------------------------------

const Ipv4Schema = z.ipv4();
const Ipv6Schema = z.ipv6();
const PREFIX_BITS = /^\d{1,3}$/;

export type AllowListCheck =
	| { ok: true; value: string }
	| { ok: false; reason: "invalid" | "too_wide" };

/**
 * Check one allow-list entry: an IPv4 or IPv6 address, or a range in CIDR
 * form. Ranges wider than the limits are refused, which covers
 * `0.0.0.0/0` and `::/0`. The value is returned trimmed and lower case.
 */
export function checkAllowListEntry(
	raw: string,
	limits: DatabaseLimits["outsideAccess"] = databaseLimits().outsideAccess
): AllowListCheck {
	const entry = raw.trim().toLowerCase();
	const slash = entry.indexOf("/");
	const address = slash === -1 ? entry : entry.slice(0, slash);
	const prefix = slash === -1 ? null : entry.slice(slash + 1);
	const v4 = Ipv4Schema.safeParse(address).success;
	const v6 = !v4 && Ipv6Schema.safeParse(address).success;
	if (!(v4 || v6)) {
		return { ok: false, reason: "invalid" };
	}
	if (prefix === null) {
		return { ok: true, value: entry };
	}
	if (!PREFIX_BITS.test(prefix)) {
		return { ok: false, reason: "invalid" };
	}
	const bits = Number(prefix);
	if (bits > (v4 ? 32 : 128)) {
		return { ok: false, reason: "invalid" };
	}
	const minBits = v4 ? limits.minIpv4PrefixBits : limits.minIpv6PrefixBits;
	if (bits < minBits) {
		return { ok: false, reason: "too_wide" };
	}
	return { ok: true, value: entry };
}

export type AllowListResult =
	| { allowList: string[]; ok: true }
	| {
			entry: string;
			ok: false;
			reason: "invalid" | "too_many" | "too_wide";
	  };

/** Check a whole allow-list (entries deduplicated, order kept). */
export function checkAllowList(
	entries: readonly string[],
	limits: DatabaseLimits["outsideAccess"] = databaseLimits().outsideAccess
): AllowListResult {
	const allowList: string[] = [];
	for (const raw of entries) {
		const checked = checkAllowListEntry(raw, limits);
		if (!checked.ok) {
			return { entry: raw, ok: false, reason: checked.reason };
		}
		if (!allowList.includes(checked.value)) {
			allowList.push(checked.value);
		}
	}
	if (allowList.length > limits.maxAllowListEntries) {
		return { entry: "", ok: false, reason: "too_many" };
	}
	return { allowList, ok: true };
}

// ---------------------------------------------------------------------------
// API contract
// ---------------------------------------------------------------------------

/**
 * Stable refusal codes of the databases routes (`error.code`).
 * `limit_reached`, `server_asleep`, `agent_too_old`, `engine_unavailable`,
 * `outside_access_unavailable`, `addon_unavailable` and `dump_missing`
 * answer 409; `range_too_wide` and `confirmation_required` answer 400.
 */
export const DATABASE_ERROR_CODES = [
	"limit_reached",
	"server_asleep",
	"agent_too_old",
	"engine_unavailable",
	"outside_access_unavailable",
	"addon_unavailable",
	"range_too_wide",
	"confirmation_required",
	"dump_missing",
] as const;
export type DatabaseErrorCode = (typeof DATABASE_ERROR_CODES)[number];

export const DatabaseOutsideAccessSchema = z.object({
	/** IPv4 or IPv6 addresses or CIDR ranges that may connect when on. */
	allowList: z.array(z.string().max(64)).max(64),
	/** Off by default. Turning it on is refused in this version. */
	enabled: z.boolean(),
});
export type DatabaseOutsideAccess = z.infer<typeof DatabaseOutsideAccessSchema>;

/** One database of a server. Never carries a password. */
export const DatabaseDtoSchema = z.object({
	createdAt: z.string(),
	/**
	 * When the dump of this database on the server's disk was taken (ISO
	 * time), or null. Present only while the server is awake.
	 */
	dumpAt: z.string().nullable().optional(),
	engine: DatabaseEngineSchema,
	/** Host name the game uses (reachable from the game only). */
	host: z.string(),
	id: z.string(),
	name: z.string(),
	outsideAccess: DatabaseOutsideAccessSchema,
	port: z.number().int(),
	user: z.string(),
});
export type DatabaseDto = z.infer<typeof DatabaseDtoSchema>;

/** What a server may do with one engine. */
export const DatabaseEngineDtoSchema = z.object({
	addonId: z.string(),
	engine: DatabaseEngineSchema,
	label: z.string(),
	/** Databases the server may hold on this engine. */
	limit: z.number().int().min(0),
	/** Memory the engine takes from the server while it has a database. */
	memoryMb: z.number().int().min(0),
	used: z.number().int().min(0),
});
export type DatabaseEngineDto = z.infer<typeof DatabaseEngineDtoSchema>;

export const DatabasesResponseSchema = z.object({
	/** The server sleeps: its databases sleep with it and cannot be changed. */
	asleep: z.boolean(),
	databases: z.array(DatabaseDtoSchema),
	engines: z.array(DatabaseEngineDtoSchema),
	/** False in this version: the switch is shown but cannot be turned on. */
	outsideAccessAvailable: z.boolean(),
	/** True on a preview without Docker: nothing real is started. */
	simulated: z.boolean(),
});
export type DatabasesResponse = z.infer<typeof DatabasesResponseSchema>;

export const CreateDatabaseInputSchema = z
	.object({
		engine: DatabaseEngineSchema,
		/** Needed for MySQL and PostgreSQL; Redis has no named databases. */
		name: z.string().max(64).optional(),
	})
	.superRefine((input, ctx) => {
		if (!DATABASE_ENGINE_INFO[input.engine].namedDatabases) {
			return;
		}
		const problem =
			input.name === undefined ? "too_short" : databaseNameProblem(input.name);
		if (problem) {
			ctx.addIssue({
				code: "custom",
				message: databaseNameProblemMessage(problem),
				path: ["name"],
			});
		}
	});
export type CreateDatabaseInput = z.infer<typeof CreateDatabaseInputSchema>;

export const UpdateDatabaseInputSchema = z.object({
	outsideAccess: z.object({
		allowList: z.array(z.string().max(64)).max(64),
		enabled: z.boolean(),
	}),
});
export type UpdateDatabaseInput = z.infer<typeof UpdateDatabaseInputSchema>;

/** `load-dump` replaces live data: the caller types the database name. */
export const LoadDatabaseDumpInputSchema = z.object({
	confirm: z.string().max(64),
});
export type LoadDatabaseDumpInput = z.infer<typeof LoadDatabaseDumpInputSchema>;

/** How the game connects. Never carries a password. */
export const DatabaseConnectionSchema = z.object({
	/** Database name (Redis: the database number, "0"). */
	database: z.string(),
	engine: DatabaseEngineSchema,
	host: z.string(),
	/** JDBC URL without credentials; null for Redis. */
	jdbcUrl: z.string().nullable(),
	port: z.number().int(),
	user: z.string(),
});
export type DatabaseConnection = z.infer<typeof DatabaseConnectionSchema>;

/**
 * Answer of create and of rotate-password: the only two answers that
 * carry a password. It is shown once and cannot be read again.
 */
export const DatabaseSecretResponseSchema = z.object({
	connection: DatabaseConnectionSchema,
	database: DatabaseDtoSchema,
	password: z.string(),
	simulated: z.boolean(),
});
export type DatabaseSecretResponse = z.infer<
	typeof DatabaseSecretResponseSchema
>;

export const DatabaseResponseSchema = z.object({
	database: DatabaseDtoSchema,
	simulated: z.boolean(),
});
export type DatabaseResponse = z.infer<typeof DatabaseResponseSchema>;

/**
 * Fields of this contract that carry a secret. They are returned once, by
 * create and by rotate-password, and the SDK and MCP generators mark them.
 */
export const SECRET_FIELDS = ["password"] as const;

// ---------------------------------------------------------------------------
// Connection details and plugin snippets
// ---------------------------------------------------------------------------

const JDBC_SCHEMES: Record<DatabaseEngineId, string | null> = {
	mysql: "jdbc:mysql",
	postgres: "jdbc:postgresql",
	redis: null,
};

/** Connection details of a database, as the game container sees it. */
export function databaseConnection(database: {
	engine: DatabaseEngineId;
	name: string;
	user: string;
}): DatabaseConnection {
	const info = DATABASE_ENGINE_INFO[database.engine];
	const scheme = JDBC_SCHEMES[database.engine];
	const name = info.namedDatabases ? database.name : "0";
	return {
		database: name,
		engine: database.engine,
		host: info.host,
		jdbcUrl: scheme ? `${scheme}://${info.host}:${info.port}/${name}` : null,
		port: info.port,
		user: database.user,
	};
}

export interface DatabaseSnippet {
	/** File the text goes into, when it is a file. */
	file: string | null;
	id: "connection-url" | "luckperms" | "sourcemod";
	label: string;
	text: string;
}

const URL_SCHEMES: Record<DatabaseEngineId, string> = {
	mysql: "mysql",
	postgres: "postgresql",
	redis: "redis",
};

/**
 * LuckPerms `config.yml` storage settings (format of the plugin's own
 * default config: `storage-method` and the `data` block).
 */
function luckPermsSnippet(
	connection: DatabaseConnection,
	password: string
): string {
	const method = connection.engine === "postgres" ? "PostgreSQL" : "MariaDB";
	return [
		`storage-method: ${method}`,
		"data:",
		`  address: ${connection.host}:${connection.port}`,
		`  database: ${connection.database}`,
		`  username: ${connection.user}`,
		`  password: '${password}'`,
		"",
	].join("\n");
}

/**
 * SourceMod `addons/sourcemod/configs/databases.cfg` entry (format of the
 * file SourceMod ships; goes inside the "Databases" block).
 */
function sourceModSnippet(
	connection: DatabaseConnection,
	password: string
): string {
	return [
		'"default"',
		"{",
		'\t"driver"\t\t\t"mysql"',
		`\t"host"\t\t\t\t"${connection.host}"`,
		`\t"database"\t\t\t"${connection.database}"`,
		`\t"user"\t\t\t\t"${connection.user}"`,
		`\t"pass"\t\t\t\t"${password}"`,
		`\t"port"\t\t\t\t"${connection.port}"`,
		"}",
		"",
	].join("\n");
}

/**
 * Ready to paste settings for common plugins. They hold the password, so
 * they are built where the password is known (the answer of create or
 * rotate) and are never stored.
 */
export function databaseSnippets(
	connection: DatabaseConnection,
	password: string
): DatabaseSnippet[] {
	const scheme = URL_SCHEMES[connection.engine];
	const snippets: DatabaseSnippet[] = [];
	if (connection.engine !== "redis") {
		snippets.push({
			file: "plugins/LuckPerms/config.yml",
			id: "luckperms",
			label: "LuckPerms",
			text: luckPermsSnippet(connection, password),
		});
	}
	if (connection.engine === "mysql") {
		snippets.push({
			file: "addons/sourcemod/configs/databases.cfg",
			id: "sourcemod",
			label: "SourceMod",
			text: sourceModSnippet(connection, password),
		});
	}
	snippets.push({
		file: null,
		id: "connection-url",
		label: "Connection URL",
		text: `${scheme}://${connection.user}:${password}@${connection.host}:${connection.port}/${connection.database}`,
	});
	return snippets;
}

// ---------------------------------------------------------------------------
// Agent RPC (feature "databases")
// ---------------------------------------------------------------------------

const EngineNameParams = z.object({
	engine: DatabaseEngineSchema,
	name: z.string().min(1).max(DATABASE_NAME_MAX_CHARS),
});

export const DatabaseCreateParamsSchema = EngineNameParams.extend({
	/** Memory limit of the engine container when it must be started. */
	memoryMb: z.number().int().min(64).max(65_536),
	password: DatabasePasswordSchema,
	user: z.string().min(1).max(DATABASE_NAME_MAX_CHARS),
});
export const DatabaseCreateResultSchema = z.object({
	ok: z.literal(true),
	simulated: z.boolean(),
});

export const DatabaseSetPasswordParamsSchema = EngineNameParams.extend({
	password: DatabasePasswordSchema,
});
export const DatabaseSetPasswordResultSchema = z.object({
	ok: z.literal(true),
	simulated: z.boolean(),
});

export const DatabaseDeleteParamsSchema = EngineNameParams;
export const DatabaseDeleteResultSchema = z.object({
	/** The last database of the engine went: its container and data are gone. */
	engineRemoved: z.boolean(),
	ok: z.literal(true),
	simulated: z.boolean(),
});

export const DatabaseLoadDumpParamsSchema = EngineNameParams;
export const DatabaseLoadDumpResultSchema = z.object({
	ok: z.literal(true),
	simulated: z.boolean(),
});

export const AgentDatabaseSchema = z.object({
	createdAt: z.number(),
	/** When the dump on the data disk was taken (ms), or null. */
	dumpAt: z.number().nullable(),
	name: z.string().max(64),
	user: z.string().max(64),
});
export type AgentDatabase = z.infer<typeof AgentDatabaseSchema>;

export const DatabaseListResultSchema = z.object({
	engines: z
		.array(
			z.object({
				databases: z.array(AgentDatabaseSchema).max(100),
				engine: DatabaseEngineSchema,
			})
		)
		.max(DATABASE_ENGINES.length),
	simulated: z.boolean(),
});
export type DatabaseListResult = z.infer<typeof DatabaseListResultSchema>;

/**
 * Folder inside the game data folder that holds the dumps written before
 * each backup, so a backup carries them: `<engine>/<name>.<ext>`.
 */
export const DATABASE_DUMP_DIR = "alchemy-database-dumps";
