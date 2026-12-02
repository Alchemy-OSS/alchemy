import type { DatabaseEngineId } from "@alchemy/shared/databases";

import type { EngineDatabase } from "./engine";

/**
 * Runs database engines for the manager. Two drivers exist: Docker (real
 * containers on the game VM) and simulated (a JSON file, for previews
 * without Docker). The manager checks names and passwords before it calls
 * a driver.
 */
export interface DatabaseDriver {
	/** Connect the game container to the database network. Never throws. */
	attachGame: () => Promise<void>;
	/** Create a database and its user; starts the engine when it is not running. */
	createDatabase: (
		engine: DatabaseEngineId,
		database: EngineDatabase & { password: string },
		context: { memoryMb: number }
	) => Promise<void>;
	/** Drop a database and its user. */
	dropDatabase: (
		engine: DatabaseEngineId,
		database: EngineDatabase
	) => Promise<void>;
	/** Write a consistent dump of one database to a host file. */
	dump: (
		engine: DatabaseEngineId,
		database: EngineDatabase,
		file: string
	) => Promise<void>;
	/** Stop the engine and delete its container and its data folder. */
	removeEngine: (engine: DatabaseEngineId) => Promise<void>;
	/** Load a dump file over the live database. */
	restore: (
		engine: DatabaseEngineId,
		database: EngineDatabase,
		file: string
	) => Promise<void>;
	/** Give the database's user a new password. */
	setPassword: (
		engine: DatabaseEngineId,
		database: EngineDatabase & { password: string },
		context: { memoryMb: number }
	) => Promise<void>;
	/** True when nothing real runs (answers carry `simulated: true`). */
	readonly simulated: boolean;
	/** Start an engine that already has databases (agent start, wake). */
	startEngine: (
		engine: DatabaseEngineId,
		context: { memoryMb: number }
	) => Promise<void>;
	/** Stop an engine and keep its data (sleep, plan change). */
	stopEngine: (engine: DatabaseEngineId) => Promise<void>;
}
