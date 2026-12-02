import {
	DATABASE_ENGINE_INFO,
	DATABASE_PASSWORD_PATTERN,
} from "@alchemy/shared/databases";

import { AgentError } from "../errors";
import { type DatabaseEngine, type EngineStep, SECRETS_MOUNT } from "./engine";

/** Server config with the password. Read by the engine's own user. */
const CONFIG_FILE = "redis.conf";
/** `REDISCLI_AUTH=<password>` for `redis-cli`, read by `docker exec --env-file`. */
const CLI_ENV_FILE = "cli.env";
/** Snapshot `redis-cli --rdb` writes into the data folder before it is moved out. */
const DUMP_STAGING_FILE = "alchemy-dump.rdb";
/** File Redis loads when it starts. */
const SNAPSHOT_FILE = "dump.rdb";
/**
 * Share of the container's memory Redis may fill with data. The rest is
 * left for the snapshot child and buffers, so the container is not killed
 * for running out of memory.
 */
const MAX_MEMORY_SHARE = 0.75;

function checked(password: string): string {
	if (!DATABASE_PASSWORD_PATTERN.test(password)) {
		throw new AgentError("invalid_params", "Invalid database password");
	}
	return password;
}

function configFile(password: string, memoryMb: number): string {
	return [
		`requirepass ${checked(password)}`,
		"dir /data",
		"save 60 1",
		`maxmemory ${Math.max(16, Math.floor(memoryMb * MAX_MEMORY_SHARE))}mb`,
		"",
	].join("\n");
}

/**
 * The password files. The config is mode 0644 because Redis reads it as
 * its own unprivileged user inside the container; on the VM the folder
 * above it is root only, so nobody else can reach the file.
 */
function passwordFiles(password: string, memoryMb: number): EngineStep[] {
	return [
		{
			content: configFile(password, memoryMb),
			kind: "secret",
			mode: 0o644,
			name: CONFIG_FILE,
		},
		{
			content: `REDISCLI_AUTH=${checked(password)}\n`,
			kind: "secret",
			mode: 0o600,
			name: CLI_ENV_FILE,
		},
	];
}

/**
 * Redis (official `redis` image): one instance with one password and no
 * named databases. The password lives in the config file the server
 * starts with, so a new password is written there and the server restarts.
 */
export const redisEngine: DatabaseEngine = {
	commandArgs: () => ["redis-server", `${SECRETS_MOUNT}/${CONFIG_FILE}`],
	containerName: DATABASE_ENGINE_INFO.redis.host,
	// The password is in the config written before the first start.
	createDatabase: () => [],
	dataMount: "/data",
	// The instance is the database: removing it removes the engine.
	dropDatabase: () => [],
	dump: (_database, file) => [
		{
			args: ["redis-cli", "--rdb", `/data/${DUMP_STAGING_FILE}`],
			envFile: CLI_ENV_FILE,
			kind: "exec",
			label: "dump database",
		},
		{ kind: "dataOut", name: DUMP_STAGING_FILE, to: file },
	],
	dumpExtension: "rdb",
	env: () => ({}),
	// Answers as soon as the server accepts connections, with or without a
	// password (an unauthenticated PING gets an error reply, exit code 0).
	healthCheck: () => ["redis-cli", "ping"],
	id: "redis",
	restore: (_database, file) => ({
		cleanup: [{ kind: "start" }],
		steps: [
			{ kind: "stop" },
			{ from: file, kind: "dataIn", name: SNAPSHOT_FILE },
		],
	}),
	secretFiles: (context) =>
		context.database
			? passwordFiles(context.database.password, context.memoryMb).flatMap(
					(step) =>
						step.kind === "secret"
							? [{ content: step.content, mode: step.mode, name: step.name }]
							: []
				)
			: [],
	setPassword: (database, context) => [
		...passwordFiles(database.password, context.memoryMb),
		{ kind: "restart" },
	],
};
