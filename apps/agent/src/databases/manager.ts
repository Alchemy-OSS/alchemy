import {
	chmod,
	copyFile,
	lstat,
	mkdir,
	readFile,
	rename,
	rm,
	writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import {
	DATABASE_DUMP_DIR,
	DATABASE_ENGINES,
	type DatabaseEngineId,
	type DatabaseLimits,
	type DatabaseListResult,
	databaseLimits,
} from "@alchemy/shared/databases";

import { AgentError, isErrno } from "../errors";
import { createLogger } from "../log";
import { dropsTo, spawnIdentity } from "../owned";
import type { Owner } from "../owner";
import { Mutex, randomId } from "../util";
import { DATABASE_ENGINE_DEFINITIONS } from "./docker-driver";
import type { DatabaseDriver } from "./driver";
import { assertDatabaseTarget, assertPassword } from "./engine";

const log = createLogger("databases");

const STATE_FILE = "state.json";
const TEMP_DIR = "tmp";

interface StoredDatabase {
	createdAt: number;
	name: string;
	user: string;
}

interface StoredEngine {
	databases: StoredDatabase[];
	memoryMb: number;
}

interface StoredState {
	engines: Partial<Record<DatabaseEngineId, StoredEngine>>;
}

/**
 * Moves dump files between the root only work folder and the game data
 * folder. The data folder belongs to the game, which could plant a
 * symlink there, so the default implementation reads and writes inside it
 * as the game's own user and never as root.
 */
export interface DumpFiles {
	/** Copy a work file into the data folder at `rel`. */
	put: (workFile: string, rel: string) => Promise<void>;
	/** Copy `rel` out of the data folder; false when there is no such file. */
	take: (rel: string, workFile: string) => Promise<boolean>;
	/** When `rel` was written (ms), or null when it is not a regular file. */
	time: (rel: string) => Promise<number | null>;
}

async function spawnOwned(
	args: string[],
	owner: Owner,
	io: { stdin?: string; stdout?: string }
): Promise<number> {
	const proc = Bun.spawn(args, {
		...spawnIdentity(owner),
		stderr: "ignore",
		stdin: io.stdin ? Bun.file(io.stdin) : "ignore",
		stdout: io.stdout ? Bun.file(io.stdout) : "ignore",
	});
	return await proc.exited;
}

/** {@link DumpFiles} on the game data folder, acting as its owner. */
export function ownedDumpFiles(
	dataDir: string,
	owner: () => Owner | null
): DumpFiles {
	return {
		put: async (workFile, rel) => {
			const target = join(dataDir, rel);
			const identity = owner();
			if (!dropsTo(identity)) {
				await mkdir(dirname(target), { recursive: true });
				await copyFile(workFile, target);
				return;
			}
			const made = await spawnOwned(
				["mkdir", "-p", "--", dirname(target)],
				identity,
				{}
			);
			const copied =
				made === 0
					? await spawnOwned(["dd", `of=${target}`, "status=none"], identity, {
							stdin: workFile,
						})
					: made;
			if (copied !== 0) {
				throw new Error("Could not write the dump into the data folder");
			}
		},
		take: async (rel, workFile) => {
			const source = join(dataDir, rel);
			const identity = owner();
			if (!dropsTo(identity)) {
				try {
					await copyFile(source, workFile);
					return true;
				} catch (error) {
					if (isErrno(error, "ENOENT")) {
						return false;
					}
					throw error;
				}
			}
			const code = await spawnOwned(["cat", "--", source], identity, {
				stdout: workFile,
			});
			return code === 0;
		},
		time: async (rel) => {
			try {
				const info = await lstat(join(dataDir, rel));
				return info.isFile() ? Math.round(info.mtimeMs) : null;
			} catch {
				return null;
			}
		},
	};
}

export interface DatabaseManagerOptions {
	driver: DatabaseDriver;
	files: DumpFiles;
	limits?: DatabaseLimits;
	now?: () => number;
	/** Root only folder on the data volume (state, work files, engine folders). */
	rootDir: string;
}

/** Path of a database's dump inside the game data folder. */
export function dumpPath(engine: DatabaseEngineId, name: string): string {
	const extension = DATABASE_ENGINE_DEFINITIONS[engine].dumpExtension;
	return `${DATABASE_DUMP_DIR}/${engine}/${name}.${extension}`;
}

/**
 * The databases of this server: which exist (a state file on the data
 * volume, so they survive sleep and a new VM), and every operation the
 * control plane or the backup step asks for. One operation runs at a time.
 * Names, users and passwords are checked here again before a driver sees
 * them, whatever the control plane sent.
 */
export class DatabaseManager {
	private readonly options: DatabaseManagerOptions;
	private readonly limits: DatabaseLimits;
	private readonly mutex = new Mutex();
	private readonly now: () => number;

	constructor(options: DatabaseManagerOptions) {
		this.options = options;
		this.limits = options.limits ?? databaseLimits();
		this.now = options.now ?? Date.now;
	}

	get simulated(): boolean {
		return this.options.driver.simulated;
	}

	private get stateFile(): string {
		return join(this.options.rootDir, STATE_FILE);
	}

	private async readState(): Promise<StoredState> {
		try {
			const parsed = JSON.parse(await readFile(this.stateFile, "utf8")) as {
				engines?: StoredState["engines"];
			};
			return { engines: parsed.engines ?? {} };
		} catch (error) {
			if (isErrno(error, "ENOENT")) {
				return { engines: {} };
			}
			throw error;
		}
	}

	private async writeState(state: StoredState): Promise<void> {
		await mkdir(this.options.rootDir, { mode: 0o700, recursive: true });
		const temp = `${this.stateFile}.tmp`;
		await writeFile(temp, JSON.stringify(state, null, 2), { mode: 0o600 });
		await rename(temp, this.stateFile);
	}

	/** A fresh root only work file path (the caller removes it). */
	private async workFile(prefix: string): Promise<string> {
		const dir = join(this.options.rootDir, TEMP_DIR);
		await mkdir(this.options.rootDir, { mode: 0o700, recursive: true });
		await mkdir(dir, { mode: 0o700, recursive: true });
		await chmod(dir, 0o700).catch(() => undefined);
		return join(dir, `${prefix}-${randomId(6)}`);
	}

	/** Start the engines that have databases (agent start). Never throws. */
	async init(): Promise<void> {
		await rm(join(this.options.rootDir, TEMP_DIR), {
			force: true,
			recursive: true,
		}).catch(() => undefined);
		await this.startAll();
	}

	/** Start every engine that has databases. Failures are logged per engine. */
	startAll(): Promise<void> {
		return this.mutex.run(async () => {
			const state = await this.readState().catch((error) => {
				log.error("could not read the databases state", error);
				return { engines: {} } as StoredState;
			});
			for (const engine of DATABASE_ENGINES) {
				const entry = state.engines[engine];
				if (!entry || entry.databases.length === 0) {
					continue;
				}
				try {
					await this.options.driver.startEngine(engine, {
						memoryMb: entry.memoryMb,
					});
				} catch (error) {
					log.error(`could not start the ${engine} engine`, error);
				}
			}
		});
	}

	/** Stop every engine and keep its data (before the volume is unmounted). */
	stopAll(): Promise<void> {
		return this.mutex.run(async () => {
			const state = await this.readState().catch(
				() => ({ engines: {} }) as StoredState
			);
			for (const engine of DATABASE_ENGINES) {
				if (!state.engines[engine]) {
					continue;
				}
				try {
					await this.options.driver.stopEngine(engine);
				} catch (error) {
					log.error(`could not stop the ${engine} engine`, error);
				}
			}
		});
	}

	/** Connect the game container to the database network when one is in use. */
	async attachGame(): Promise<void> {
		const state = await this.readState().catch(
			() => ({ engines: {} }) as StoredState
		);
		const used = DATABASE_ENGINES.some(
			(engine) => (state.engines[engine]?.databases.length ?? 0) > 0
		);
		if (used) {
			await this.options.driver.attachGame();
		}
	}

	async create(params: {
		engine: DatabaseEngineId;
		memoryMb: number;
		name: string;
		password: string;
		user: string;
	}): Promise<{ ok: true; simulated: boolean }> {
		// Checked before anything else: a hostile name runs no command.
		assertDatabaseTarget(params.engine, params.name, params.user);
		assertPassword(params.password);
		return await this.mutex.run(async () => {
			const state = await this.readState();
			const entry = state.engines[params.engine] ?? {
				databases: [],
				memoryMb: params.memoryMb,
			};
			if (entry.databases.some((item) => item.name === params.name)) {
				throw new AgentError("already_exists", "The database already exists");
			}
			if (
				entry.databases.length >=
				this.limits.engines[params.engine].maxDatabases
			) {
				throw new AgentError("invalid_params", "Database limit reached");
			}
			const first = entry.databases.length === 0;
			const database = { name: params.name, user: params.user };
			try {
				await this.options.driver.createDatabase(
					params.engine,
					{ ...database, password: params.password },
					{ memoryMb: entry.memoryMb }
				);
			} catch (error) {
				await this.undoCreate(params.engine, database, first, error);
				throw error;
			}
			entry.databases.push({ ...database, createdAt: this.now() });
			state.engines[params.engine] = entry;
			await this.writeState(state);
			log.info("database created", {
				engine: params.engine,
				name: params.name,
			});
			return { ok: true, simulated: this.simulated };
		});
	}

	/** Remove what a failed create may have left behind. Never throws. */
	private async undoCreate(
		engine: DatabaseEngineId,
		database: { name: string; user: string },
		first: boolean,
		cause: unknown
	): Promise<void> {
		const code = cause instanceof AgentError ? cause.code : "internal";
		if (code === "unsupported" || code === "invalid_params") {
			// Refused before any command ran: nothing to clean up.
			return;
		}
		try {
			if (first) {
				await this.options.driver.removeEngine(engine);
			} else {
				await this.options.driver.dropDatabase(engine, database);
			}
		} catch (error) {
			log.warn("cleanup after a failed create did not finish", error);
		}
	}

	private existing(
		state: StoredState,
		engine: DatabaseEngineId,
		name: string
	): { database: StoredDatabase; entry: StoredEngine } {
		const entry = state.engines[engine];
		const database = entry?.databases.find((item) => item.name === name);
		if (!(entry && database)) {
			throw new AgentError("not_found", "Database not found");
		}
		return { database, entry };
	}

	async setPassword(params: {
		engine: DatabaseEngineId;
		name: string;
		password: string;
	}): Promise<{ ok: true; simulated: boolean }> {
		assertDatabaseTarget(params.engine, params.name);
		assertPassword(params.password);
		return await this.mutex.run(async () => {
			const state = await this.readState();
			const { database, entry } = this.existing(
				state,
				params.engine,
				params.name
			);
			await this.options.driver.setPassword(
				params.engine,
				{
					name: database.name,
					password: params.password,
					user: database.user,
				},
				{ memoryMb: entry.memoryMb }
			);
			log.info("database password changed", {
				engine: params.engine,
				name: params.name,
			});
			return { ok: true, simulated: this.simulated };
		});
	}

	async delete(params: {
		engine: DatabaseEngineId;
		name: string;
	}): Promise<{ engineRemoved: boolean; ok: true; simulated: boolean }> {
		assertDatabaseTarget(params.engine, params.name);
		return await this.mutex.run(async () => {
			const state = await this.readState();
			const { database, entry } = this.existing(
				state,
				params.engine,
				params.name
			);
			const last = entry.databases.length === 1;
			if (last) {
				// The last database: the container and its data folder go too.
				await this.options.driver.removeEngine(params.engine);
				delete state.engines[params.engine];
			} else {
				await this.options.driver.dropDatabase(params.engine, {
					name: database.name,
					user: database.user,
				});
				entry.databases = entry.databases.filter(
					(item) => item.name !== params.name
				);
			}
			await this.writeState(state);
			log.info("database deleted", {
				engine: params.engine,
				engineRemoved: last,
				name: params.name,
			});
			return { engineRemoved: last, ok: true, simulated: this.simulated };
		});
	}

	async list(): Promise<DatabaseListResult> {
		const state = await this.readState();
		const engines: DatabaseListResult["engines"] = [];
		for (const engine of DATABASE_ENGINES) {
			const entry = state.engines[engine];
			if (!entry) {
				continue;
			}
			const databases: DatabaseListResult["engines"][number]["databases"] = [];
			for (const database of entry.databases) {
				databases.push({
					createdAt: database.createdAt,
					dumpAt: await this.options.files.time(
						dumpPath(engine, database.name)
					),
					name: database.name,
					user: database.user,
				});
			}
			engines.push({ databases, engine });
		}
		return { engines, simulated: this.simulated };
	}

	/** Load the dump in the data folder over the live database. */
	async loadDump(params: {
		engine: DatabaseEngineId;
		name: string;
	}): Promise<{ ok: true; simulated: boolean }> {
		assertDatabaseTarget(params.engine, params.name);
		return await this.mutex.run(async () => {
			const state = await this.readState();
			const { database } = this.existing(state, params.engine, params.name);
			const work = await this.workFile("load");
			try {
				const found = await this.options.files.take(
					dumpPath(params.engine, params.name),
					work
				);
				if (!found) {
					throw new AgentError(
						"not_found",
						"There is no dump of this database on the server"
					);
				}
				await this.options.driver.restore(
					params.engine,
					{ name: database.name, user: database.user },
					work
				);
			} finally {
				await rm(work, { force: true });
			}
			log.info("database dump loaded", {
				engine: params.engine,
				name: params.name,
			});
			return { ok: true, simulated: this.simulated };
		});
	}

	/**
	 * Write a consistent dump of every database into the data folder, so
	 * the backup that follows carries them. Throws on the first failure: a
	 * backup without its database dumps must fail, never pass silently.
	 */
	dumpAll(): Promise<void> {
		return this.mutex.run(async () => {
			const state = await this.readState();
			for (const engine of DATABASE_ENGINES) {
				for (const database of state.engines[engine]?.databases ?? []) {
					const work = await this.workFile("dump");
					try {
						await this.options.driver.dump(
							engine,
							{ name: database.name, user: database.user },
							work
						);
						await this.options.files.put(work, dumpPath(engine, database.name));
					} catch (error) {
						const message =
							error instanceof Error ? error.message : String(error);
						throw new Error(
							`Database dump failed (${engine} ${database.name}): ${message}`
						);
					} finally {
						await rm(work, { force: true });
					}
				}
			}
		});
	}
}
