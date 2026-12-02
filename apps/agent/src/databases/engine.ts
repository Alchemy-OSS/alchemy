import {
	DATABASE_PASSWORD_PATTERN,
	type DatabaseEngineId,
	databaseUserFor,
	isValidDatabaseTarget,
} from "@alchemy/shared/databases";

import { AgentError } from "../errors";

/** Where the secrets folder of an engine is mounted (read only) in its container. */
export const SECRETS_MOUNT = "/run/secrets/alchemy";

/** A database and its user, as an engine sees it. */
export interface EngineDatabase {
	name: string;
	user: string;
}

/**
 * One thing a driver does for an engine. Commands are always an argument
 * array (never a shell string); a password only ever travels in `stdin` or
 * in the content of a root only file, never in `args`.
 */
export type EngineStep =
	| {
			/** Run `args` inside the engine container. */
			kind: "exec";
			args: string[];
			/** File in the secrets folder with `KEY=value` lines for the command. */
			envFile?: string;
			/** Short name for error texts ("create database"). */
			label: string;
			/** Text sent on standard input. */
			stdin?: string;
			/** Host file sent on standard input. */
			stdinFile?: string;
			/** Host file that receives standard output. */
			stdoutFile?: string;
	  }
	/** Write a file into the engine's secrets folder. */
	| { kind: "secret"; content: string; mode: number; name: string }
	/** Delete a file from the engine's secrets folder. */
	| { kind: "dropSecret"; name: string }
	/** Copy a host file into the engine's data folder as `name`. */
	| { kind: "dataIn"; from: string; name: string }
	/** Move `name` out of the engine's data folder to a host file. */
	| { kind: "dataOut"; name: string; to: string }
	| { kind: "restart" }
	| { kind: "start" }
	| { kind: "stop" };

export interface EngineStartContext {
	/** Made on the VM, kept in a root only file, never leaves the VM. */
	adminPassword: string;
	/** The database being created when the engine starts for the first time. */
	database: (EngineDatabase & { password: string }) | null;
	memoryMb: number;
}

/**
 * What the agent needs to know to run one database engine. Every method is
 * pure: it builds argument arrays, file contents and standard input, and
 * the driver runs them. Names and passwords are checked by the caller
 * ({@link assertDatabaseTarget}, {@link assertPassword}) before any method
 * is called, and each engine quotes them again.
 */
export interface DatabaseEngine {
	/** Arguments after the image name in `docker run` (the server command). */
	commandArgs: () => string[];
	/** Container name, and the host name the game uses. */
	readonly containerName: string;
	/** Steps that create a database and its user. */
	createDatabase: (
		database: EngineDatabase & { password: string },
		context: { memoryMb: number }
	) => EngineStep[];
	/** Where the data folder is mounted in the container. */
	readonly dataMount: string;
	/** Steps that drop a database and its user. */
	dropDatabase: (database: EngineDatabase) => EngineStep[];
	/** Steps that write a consistent dump of one database to `file`. */
	dump: (database: EngineDatabase, file: string) => EngineStep[];
	/** File extension of a dump ("sql", "rdb"). */
	readonly dumpExtension: string;
	/** Environment of the container. Holds paths of secret files, never a secret. */
	env: () => Record<string, string>;
	/** Command run inside the container; exit 0 means the engine is ready. */
	healthCheck: () => string[];
	readonly id: DatabaseEngineId;
	/**
	 * Steps that load `file` over the live database, and steps that always
	 * run afterwards. `tempPassword` is for a helper user the engine may
	 * need for the load; it is dropped in `cleanup`.
	 */
	restore: (
		database: EngineDatabase,
		file: string,
		tempPassword: string
	) => { cleanup: EngineStep[]; steps: EngineStep[] };
	/** Files written to the secrets folder before the container first starts. */
	secretFiles: (
		context: EngineStartContext
	) => { content: string; mode: number; name: string }[];
	/** Steps that give the database's user a new password. */
	setPassword: (
		database: EngineDatabase & { password: string },
		context: { memoryMb: number }
	) => EngineStep[];
}

/** Refuse a database or user name the shared rules do not allow. */
export function assertDatabaseTarget(
	engine: DatabaseEngineId,
	name: string,
	user?: string
): void {
	if (!isValidDatabaseTarget(engine, name)) {
		throw new AgentError("invalid_params", "Invalid database name");
	}
	if (user !== undefined && user !== databaseUserFor(engine, name)) {
		throw new AgentError("invalid_params", "Invalid database user");
	}
}

/** Refuse a password that is not a generated one (it could need quoting). */
export function assertPassword(password: string): void {
	if (!DATABASE_PASSWORD_PATTERN.test(password)) {
		throw new AgentError("invalid_params", "Invalid database password");
	}
}

/** Replace every secret in `text`, so an error text can be logged and returned. */
export function scrubSecrets(text: string, secrets: readonly string[]): string {
	let out = text;
	for (const secret of secrets) {
		if (secret.length >= 4) {
			out = out.split(secret).join("[REDACTED]");
		}
	}
	return out;
}
