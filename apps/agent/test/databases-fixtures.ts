/**
 * Shared fixtures of the agent database tests: a recording command runner,
 * managers on the Docker and the simulated driver, and fresh folders per test.
 */
import { afterEach, beforeEach } from "bun:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseEngineId } from "@alchemy/shared/databases";

import type {
	DatabaseCommandOptions,
	DatabaseCommandRunner,
} from "../src/databases/docker-command";
import { DockerDatabaseDriver } from "../src/databases/docker-driver";
import { ownedDumpFiles } from "../src/databases/dump-files";
import { DatabaseManager } from "../src/databases/manager";
import { SimulatedDatabaseDriver } from "../src/databases/simulated-driver";
import { AgentError } from "../src/errors";
import { tempDir } from "./helpers";

export const PASSWORD = "Abcdefghijklmnopqrstuvwxyz012345";
export const NEW_PASSWORD = "Zyxwvutsrqponmlkjihgfedcba543210";
const DIGEST = `sha256:${"a".repeat(64)}`;
export const PINNED: Record<DatabaseEngineId, string> = {
	mysql: `mariadb@${DIGEST}`,
	postgres: `postgres@${DIGEST}`,
	redis: `redis@${DIGEST}`,
};

export interface Call {
	args: string[];
	options?: DatabaseCommandOptions;
}

type Answer = Partial<{ code: number; stderr: string; stdout: string }>;

/**
 * A command runner that records every call. By default no container and
 * no network exist yet, the image is cached, the host rule is in place and
 * every other command succeeds.
 */
export function fakeRunner(override?: (call: Call) => Answer | undefined) {
	const calls: Call[] = [];
	const run: DatabaseCommandRunner = (args, options) => {
		const call = { args, options };
		calls.push(call);
		const custom = override?.(call);
		if (custom) {
			return Promise.resolve({ code: 0, stderr: "", stdout: "", ...custom });
		}
		const [binary, first, second] = args;
		const missing =
			binary === "docker" &&
			((first === "inspect" && args.includes("container")) ||
				(first === "network" && second === "inspect"));
		return Promise.resolve({ code: missing ? 1 : 0, stderr: "", stdout: "" });
	};
	return { calls, run };
}

export const commandsOf = (calls: Call[]) =>
	calls.map((call) => call.args.slice(0, 3).join(" "));

/** Folders of the running test, fresh for each test once {@link setUpDatabaseDirs} ran. */
export const dirs = { base: "", dataDir: "", rootDir: "" };

/** A new temporary base folder (game data and database root) for every test. */
export function setUpDatabaseDirs(): void {
	let cleanup: () => Promise<void> = async () => undefined;
	beforeEach(async () => {
		const t = await tempDir("agent-databases-");
		({ cleanup } = t);
		dirs.base = t.dir;
		dirs.dataDir = join(t.dir, "data");
		dirs.rootDir = join(t.dir, "databases");
		await mkdir(dirs.dataDir);
	});
	afterEach(async () => {
		await cleanup();
	});
}

export function dockerManager(
	runner: ReturnType<typeof fakeRunner>,
	images: Record<DatabaseEngineId, string> = PINNED
) {
	return new DatabaseManager({
		driver: new DockerDatabaseDriver({
			healthDelayMs: 0,
			images,
			rootDir: dirs.rootDir,
			run: runner.run,
			sleep: () => Promise.resolve(),
		}),
		files: ownedDumpFiles(dirs.dataDir, () => null),
		now: () => 1_800_000_000_000,
		rootDir: dirs.rootDir,
	});
}

export function simulatedManager() {
	const driver = new SimulatedDatabaseDriver({
		now: () => 1_800_000_000_000,
		rootDir: dirs.rootDir,
	});
	const manager = new DatabaseManager({
		driver,
		files: ownedDumpFiles(dirs.dataDir, () => null),
		now: () => 1_800_000_000_000,
		rootDir: dirs.rootDir,
	});
	return { driver, manager };
}

export const mysqlDatabase = {
	engine: "mysql" as const,
	memoryMb: 384,
	name: "luckperms",
	password: PASSWORD,
	user: "luckperms",
};

export async function codeOf(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
		return "resolved";
	} catch (error) {
		return error instanceof AgentError ? error.code : "other";
	}
}
