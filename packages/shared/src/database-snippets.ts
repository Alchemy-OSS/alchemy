import {
	DATABASE_ENGINE_INFO,
	type DatabaseConnection,
	type DatabaseEngineId,
} from "./databases";

/** Databases add-on: connection details of a database and the plugin config snippets that use them. */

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
