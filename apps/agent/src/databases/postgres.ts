import {
	DATABASE_ENGINE_INFO,
	DATABASE_NAME_PATTERN,
	DATABASE_PASSWORD_PATTERN,
} from "@alchemy/shared/databases";

import { AgentError } from "../errors";
import { type DatabaseEngine, type EngineStep, SECRETS_MOUNT } from "./engine";

const ADMIN_PASSWORD_FILE = "admin-password";
const SUPERUSER = "postgres";

/** A name inside double quotes. The pattern has no quote or backslash. */
function identifier(name: string): string {
	if (!DATABASE_NAME_PATTERN.test(name)) {
		throw new AgentError("invalid_params", "Invalid database name");
	}
	return `"${name}"`;
}

/** A generated password inside single quotes. */
function passwordLiteral(password: string): string {
	if (!DATABASE_PASSWORD_PATTERN.test(password)) {
		throw new AgentError("invalid_params", "Invalid database password");
	}
	return `'${password}'`;
}

function psqlArgs(user: string, database: string): string[] {
	return [
		"psql",
		"--no-psqlrc",
		"--quiet",
		"--set",
		"ON_ERROR_STOP=1",
		"--username",
		user,
		"--dbname",
		database,
	];
}

/**
 * `psql` as the superuser over the container's local socket (the image
 * trusts local connections, so no password is passed), SQL on standard
 * input. Statement logging is turned off for the session first, so a
 * failed statement with a password in it never reaches the engine's log.
 */
function adminSql(label: string, sql: string[]): EngineStep {
	return {
		args: psqlArgs(SUPERUSER, SUPERUSER),
		kind: "exec",
		label,
		stdin: `${[
			"SET log_statement = 'none';",
			"SET log_min_error_statement = 'panic';",
			...sql,
		].join("\n")}\n`,
	};
}

/**
 * PostgreSQL (official `postgres` image). Each database is owned by its
 * own login role; connections from other containers need the password.
 */
export const postgresEngine: DatabaseEngine = {
	commandArgs: () => [],
	containerName: DATABASE_ENGINE_INFO.postgres.host,
	createDatabase: (database) => [
		adminSql("create database", [
			`CREATE ROLE ${identifier(database.user)} LOGIN PASSWORD ${passwordLiteral(database.password)};`,
			`CREATE DATABASE ${identifier(database.name)} OWNER ${identifier(database.user)};`,
			`REVOKE ALL ON DATABASE ${identifier(database.name)} FROM PUBLIC;`,
		]),
	],
	// Data path of the image for version 17 and below.
	dataMount: "/var/lib/postgresql/data",
	dropDatabase: (database) => [
		adminSql("drop database", [
			`DROP DATABASE IF EXISTS ${identifier(database.name)} WITH (FORCE);`,
			`DROP ROLE IF EXISTS ${identifier(database.user)};`,
		]),
	],
	dump: (database, file) => {
		identifier(database.name);
		return [
			{
				args: [
					"pg_dump",
					"--username",
					SUPERUSER,
					"--no-owner",
					"--no-privileges",
					"--clean",
					"--if-exists",
					"--dbname",
					database.name,
				],
				kind: "exec",
				label: "dump database",
				stdoutFile: file,
			},
		];
	},
	dumpExtension: "sql",
	env: () => ({
		POSTGRES_PASSWORD_FILE: `${SECRETS_MOUNT}/${ADMIN_PASSWORD_FILE}`,
	}),
	healthCheck: () => ["pg_isready", "--username", SUPERUSER],
	id: "postgres",
	// A dump is loaded as the database's own role, which is not a superuser,
	// so a dump file changed by hand cannot reach another database.
	restore: (database, file) => {
		identifier(database.name);
		identifier(database.user);
		return {
			cleanup: [],
			steps: [
				{
					args: psqlArgs(database.user, database.name),
					kind: "exec",
					label: "load dump",
					stdinFile: file,
				},
			],
		};
	},
	secretFiles: (context) => [
		{ content: context.adminPassword, mode: 0o600, name: ADMIN_PASSWORD_FILE },
	],
	setPassword: (database) => [
		adminSql("set password", [
			`ALTER ROLE ${identifier(database.user)} PASSWORD ${passwordLiteral(database.password)};`,
		]),
	],
};
