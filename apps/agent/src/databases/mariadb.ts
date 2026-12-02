import {
	DATABASE_ENGINE_INFO,
	DATABASE_NAME_PATTERN,
	DATABASE_PASSWORD_PATTERN,
} from "@alchemy/shared/databases";

import { AgentError } from "../errors";
import { type DatabaseEngine, type EngineStep, SECRETS_MOUNT } from "./engine";

/** Root password file read by the image's entrypoint on first start. */
const ADMIN_PASSWORD_FILE = "admin-password";
/** Client option file with the root login, read by `mariadb` and `mariadb-dump`. */
const ADMIN_OPTION_FILE = "admin.cnf";
/** Client option file of the helper user a dump is loaded as. */
const RESTORE_OPTION_FILE = "restore.cnf";
/** Helper user of a load. The `alchemy` prefix is reserved, so it never collides. */
const RESTORE_USER = "alchemy_restore";

/** A name inside backticks. The pattern has no backtick, quote or backslash. */
function identifier(name: string): string {
	if (!DATABASE_NAME_PATTERN.test(name)) {
		throw new AgentError("invalid_params", "Invalid database name");
	}
	return `\`${name}\``;
}

/**
 * A database name in a GRANT. `_` is a one character wildcard there, so it
 * is escaped; without that a grant on `my_db` would also cover `myxdb`.
 */
function grantTarget(name: string): string {
	if (!DATABASE_NAME_PATTERN.test(name)) {
		throw new AgentError("invalid_params", "Invalid database name");
	}
	return `\`${name.replaceAll("_", "\\_")}\`.*`;
}

/** A text value inside single quotes. Only names and generated passwords pass. */
function literal(value: string): string {
	if (
		!(
			DATABASE_NAME_PATTERN.test(value) || DATABASE_PASSWORD_PATTERN.test(value)
		)
	) {
		throw new AgentError("invalid_params", "Invalid database value");
	}
	return `'${value}'`;
}

function optionFile(user: string, password: string): string {
	return `[client]\nuser=${user}\npassword=${password}\n`;
}

/** `mariadb` as root, reading SQL from standard input. */
function adminSql(label: string, sql: string[]): EngineStep {
	return {
		args: [
			"mariadb",
			`--defaults-extra-file=${SECRETS_MOUNT}/${ADMIN_OPTION_FILE}`,
			"--batch",
			"--skip-column-names",
		],
		kind: "exec",
		label,
		stdin: `${sql.join("\n")}\n`,
	};
}

/**
 * MySQL, served by MariaDB (official `mariadb` image). Root may only log in
 * from inside the container (`MARIADB_ROOT_HOST=localhost`); each database
 * has one user with all rights on that database and nothing else.
 */
export const mariadbEngine: DatabaseEngine = {
	commandArgs: () => [],
	containerName: DATABASE_ENGINE_INFO.mysql.host,
	createDatabase: (database) => [
		adminSql("create database", [
			`CREATE DATABASE ${identifier(database.name)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`,
			`CREATE USER ${literal(database.user)}@'%' IDENTIFIED BY ${literal(database.password)};`,
			`GRANT ALL PRIVILEGES ON ${grantTarget(database.name)} TO ${literal(database.user)}@'%';`,
		]),
	],
	dataMount: "/var/lib/mysql",
	dropDatabase: (database) => [
		adminSql("drop database", [
			`DROP DATABASE IF EXISTS ${identifier(database.name)};`,
			`DROP USER IF EXISTS ${literal(database.user)}@'%';`,
		]),
	],
	dump: (database, file) => {
		identifier(database.name);
		return [
			{
				args: [
					"mariadb-dump",
					`--defaults-extra-file=${SECRETS_MOUNT}/${ADMIN_OPTION_FILE}`,
					"--single-transaction",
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
		MARIADB_ROOT_HOST: "localhost",
		MARIADB_ROOT_PASSWORD_FILE: `${SECRETS_MOUNT}/${ADMIN_PASSWORD_FILE}`,
	}),
	healthCheck: () => ["healthcheck.sh", "--connect", "--innodb_initialized"],
	id: "mysql",
	// A dump is loaded as a helper user that only has rights on this one
	// database, so a dump file changed by hand cannot touch another
	// database, the users or the server settings.
	restore: (database, file, tempPassword) => {
		identifier(database.name);
		return {
			cleanup: [
				adminSql("remove the load user", [
					`DROP USER IF EXISTS '${RESTORE_USER}'@'localhost';`,
				]),
				{ kind: "dropSecret", name: RESTORE_OPTION_FILE },
			],
			steps: [
				adminSql("prepare the load user", [
					`DROP USER IF EXISTS '${RESTORE_USER}'@'localhost';`,
					`CREATE USER '${RESTORE_USER}'@'localhost' IDENTIFIED BY ${literal(tempPassword)};`,
					`GRANT ALL PRIVILEGES ON ${grantTarget(database.name)} TO '${RESTORE_USER}'@'localhost';`,
				]),
				{
					content: optionFile(RESTORE_USER, tempPassword),
					kind: "secret",
					mode: 0o600,
					name: RESTORE_OPTION_FILE,
				},
				{
					args: [
						"mariadb",
						`--defaults-extra-file=${SECRETS_MOUNT}/${RESTORE_OPTION_FILE}`,
						database.name,
					],
					kind: "exec",
					label: "load dump",
					stdinFile: file,
				},
			],
		};
	},
	secretFiles: (context) => [
		{ content: context.adminPassword, mode: 0o600, name: ADMIN_PASSWORD_FILE },
		{
			content: optionFile("root", context.adminPassword),
			mode: 0o600,
			name: ADMIN_OPTION_FILE,
		},
	],
	setPassword: (database) => [
		adminSql("set password", [
			`ALTER USER ${literal(database.user)}@'%' IDENTIFIED BY ${literal(database.password)};`,
		]),
	],
};
