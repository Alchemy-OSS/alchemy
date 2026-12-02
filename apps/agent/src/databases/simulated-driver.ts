import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseEngineId } from "@alchemy/shared/databases";

import { AgentError, isErrno } from "../errors";
import type { DatabaseDriver } from "./driver";
import type { EngineDatabase } from "./engine";

interface SimulatedDatabase {
	createdAt: number;
	/** Counts password changes; the password itself is never kept. */
	passwordVersion: number;
	user: string;
}

interface SimulatedEngine {
	databases: Record<string, SimulatedDatabase>;
	memoryMb: number;
	running: boolean;
}

export interface SimulatedState {
	engines: Partial<Record<DatabaseEngineId, SimulatedEngine>>;
}

const STATE_FILE = "simulated-engines.json";

/**
 * Stands in for Docker on a preview (local provisioner, process runtime):
 * it keeps engines, databases and users in a small JSON file and answers
 * every operation, so the panel flows work end to end. Nothing real is
 * started and no password is ever written down.
 */
export class SimulatedDatabaseDriver implements DatabaseDriver {
	readonly simulated = true;
	private readonly now: () => number;
	private readonly rootDir: string;

	constructor(options: { now?: () => number; rootDir: string }) {
		this.rootDir = options.rootDir;
		this.now = options.now ?? Date.now;
	}

	private get file(): string {
		return join(this.rootDir, STATE_FILE);
	}

	/** The state file's content (tests and `database.list` read it). */
	async read(): Promise<SimulatedState> {
		try {
			const parsed = JSON.parse(await readFile(this.file, "utf8")) as {
				engines?: SimulatedState["engines"];
			};
			return { engines: parsed.engines ?? {} };
		} catch (error) {
			if (isErrno(error, "ENOENT")) {
				return { engines: {} };
			}
			throw error;
		}
	}

	private async write(state: SimulatedState): Promise<void> {
		await mkdir(this.rootDir, { recursive: true });
		const temp = `${this.file}.tmp`;
		await writeFile(temp, JSON.stringify(state, null, 2));
		await rename(temp, this.file);
	}

	private async engineOf(
		engine: DatabaseEngineId
	): Promise<{ entry: SimulatedEngine; state: SimulatedState }> {
		const state = await this.read();
		const entry = state.engines[engine];
		if (!entry) {
			throw new AgentError("not_found", `The ${engine} engine does not exist`);
		}
		return { entry, state };
	}

	attachGame(): Promise<void> {
		return Promise.resolve();
	}

	async createDatabase(
		engine: DatabaseEngineId,
		database: EngineDatabase & { password: string },
		context: { memoryMb: number }
	): Promise<void> {
		const state = await this.read();
		const entry = state.engines[engine] ?? {
			databases: {},
			memoryMb: context.memoryMb,
			running: true,
		};
		if (entry.databases[database.name]) {
			throw new AgentError("already_exists", "The database already exists");
		}
		entry.running = true;
		entry.databases[database.name] = {
			createdAt: this.now(),
			passwordVersion: 1,
			user: database.user,
		};
		state.engines[engine] = entry;
		await this.write(state);
	}

	async dropDatabase(
		engine: DatabaseEngineId,
		database: EngineDatabase
	): Promise<void> {
		const { entry, state } = await this.engineOf(engine);
		delete entry.databases[database.name];
		await this.write(state);
	}

	async dump(
		engine: DatabaseEngineId,
		database: EngineDatabase,
		file: string
	): Promise<void> {
		const { entry } = await this.engineOf(engine);
		if (!entry.databases[database.name]) {
			throw new AgentError("not_found", "The database does not exist");
		}
		await writeFile(
			file,
			`-- Simulated dump of ${engine} database ${database.name}\n`
		);
	}

	async removeEngine(engine: DatabaseEngineId): Promise<void> {
		const state = await this.read();
		delete state.engines[engine];
		await this.write(state);
	}

	async restore(
		engine: DatabaseEngineId,
		database: EngineDatabase,
		file: string
	): Promise<void> {
		const { entry } = await this.engineOf(engine);
		if (!entry.databases[database.name]) {
			throw new AgentError("not_found", "The database does not exist");
		}
		await stat(file);
	}

	async setPassword(
		engine: DatabaseEngineId,
		database: EngineDatabase & { password: string }
	): Promise<void> {
		const { entry, state } = await this.engineOf(engine);
		const existing = entry.databases[database.name];
		if (!existing) {
			throw new AgentError("not_found", "The database does not exist");
		}
		existing.passwordVersion += 1;
		await this.write(state);
	}

	async startEngine(engine: DatabaseEngineId): Promise<void> {
		const state = await this.read();
		const entry = state.engines[engine];
		if (entry) {
			entry.running = true;
			await this.write(state);
		}
	}

	async stopEngine(engine: DatabaseEngineId): Promise<void> {
		const state = await this.read();
		const entry = state.engines[engine];
		if (entry) {
			entry.running = false;
			await this.write(state);
		}
	}
}
