import { test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoBinary, MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

export interface TestMongo {
	stop: () => Promise<void>;
	uri: string;
}

function freePort(): number {
	const server = Bun.listen({
		hostname: "127.0.0.1",
		port: 0,
		socket: { data: () => undefined },
	});
	const { port } = server;
	server.stop(true);
	return port;
}

async function waitForPort(port: number, timeoutMs: number): Promise<boolean> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const socket = await Bun.connect({
				hostname: "127.0.0.1",
				port,
				socket: { data: () => undefined },
			});
			socket.end();
			return true;
		} catch {
			await Bun.sleep(100);
		}
	}
	return false;
}

/** Spawn the downloaded mongod directly (MongoMemoryServer's port probe fails without IPv6). */
async function spawnMongod(): Promise<TestMongo> {
	const binary = await MongoBinary.getPath();
	const port = freePort();
	const dbPath = mkdtempSync(join(tmpdir(), "alchemy-mongod-"));
	const proc = Bun.spawn(
		[
			binary,
			"--port",
			String(port),
			"--bind_ip",
			"127.0.0.1",
			"--dbpath",
			dbPath,
			"--quiet",
		],
		{
			stderr: "ignore",
			stdout: "ignore",
		}
	);
	if (!(await waitForPort(port, 30_000))) {
		proc.kill("SIGKILL");
		throw new Error("mongod did not start");
	}
	return {
		async stop() {
			// The data is thrown away, so no clean shutdown: on a busy runner that
			// took longer than the 5 seconds a hook has.
			proc.kill("SIGKILL");
			await proc.exited;
			rmSync(dbPath, { force: true, recursive: true });
		},
		uri: `mongodb://127.0.0.1:${port}/alchemy-test`,
	};
}

const MONGO_URL = /^(mongodb(?:\+srv)?:\/\/[^/?]+)(?:\/([^?]*))?(\?.*)?$/;

/**
 * The URI of a database of its own on the server of `url` (TEST_MONGO_URL):
 * the URL's database name (default `alchemy-test`) plus a unique suffix, so
 * test files sharing one MongoDB never see each other's documents, as with
 * a mongod per file.
 */
export function isolatedDatabaseUri(url: string, suffix: string): string {
	const match = MONGO_URL.exec(url);
	if (!match) {
		throw new Error(`TEST_MONGO_URL is not a mongodb:// URL: ${url}`);
	}
	const [, hosts, database, options = ""] = match;
	return `${hosts}/${database || "alchemy-test"}-${suffix}${options}`;
}

/** A database of its own on TEST_MONGO_URL, dropped on stop. */
function externalMongo(url: string): TestMongo {
	const uri = isolatedDatabaseUri(
		url,
		`${process.pid}-${crypto.randomUUID().slice(0, 8)}`
	);
	return {
		async stop() {
			const connection = await mongoose.createConnection(uri).asPromise();
			try {
				await connection.dropDatabase();
			} finally {
				await connection.close();
			}
		},
		uri,
	};
}

/** REQUIRE_MONGO=1 (CI, e2e lane): an unavailable MongoDB fails the run. */
export const REQUIRE_MONGO = process.env.REQUIRE_MONGO === "1";

/**
 * SKIP_MONGO=1 (the quick lane, `bun run test`): Mongo tests report as
 * skipped without looking for a mongod. Contradicts REQUIRE_MONGO=1.
 */
export const SKIP_MONGO = process.env.SKIP_MONGO === "1";

function unavailable(error: unknown): null {
	if (REQUIRE_MONGO) {
		throw new Error(
			`MongoDB unavailable and REQUIRE_MONGO=1: ${String(error)}`
		);
	}
	process.stderr.write(
		`[test] MongoDB unavailable, skipping integration tests: ${String(error)}\n`
	);
	return null;
}

/**
 * Whether a mongod can be obtained (TEST_MONGO_URL, or the
 * mongodb-memory-server binary, downloaded if needed). Probed once per
 * process at import so mongo tests register as skipped, not passed, when
 * it is missing. With REQUIRE_MONGO=1 a missing binary throws.
 */
async function probeMongo(): Promise<boolean> {
	if (SKIP_MONGO) {
		if (REQUIRE_MONGO) {
			throw new Error("SKIP_MONGO=1 and REQUIRE_MONGO=1 contradict each other");
		}
		return false;
	}
	if (process.env.TEST_MONGO_URL) {
		return true;
	}
	try {
		await MongoBinary.getPath();
		return true;
	} catch (error) {
		return unavailable(error) !== null;
	}
}

export const MONGO_AVAILABLE: boolean = await probeMongo();

/**
 * `test` for a MongoDB-backed case: skipped (reported as skip) when no
 * mongod is available; `getMongo` is the file's started instance.
 */
export function mongoTest(getMongo: () => TestMongo | null) {
	return (name: string, fn: () => Promise<void>, timeout = 60_000) =>
		(MONGO_AVAILABLE ? test : test.skip)(
			name,
			async () => {
				if (!getMongo()) {
					if (REQUIRE_MONGO) {
						throw new Error("MongoDB did not start (REQUIRE_MONGO=1)");
					}
					return;
				}
				await fn();
			},
			timeout
		);
}

/**
 * Start a throwaway MongoDB (a database of its own on TEST_MONGO_URL when
 * set, else the mongodb-memory-server binary spawned directly, falling back
 * to MongoMemoryServer). Returns null when no mongod can be obtained (e.g.
 * offline) so integration tests can skip; throws instead with REQUIRE_MONGO=1.
 */
export async function startTestMongo(): Promise<TestMongo | null> {
	if (SKIP_MONGO) {
		return null;
	}
	if (process.env.TEST_MONGO_URL) {
		return externalMongo(process.env.TEST_MONGO_URL);
	}
	try {
		return await spawnMongod();
	} catch {
		// Fall back to the managed server below.
	}
	try {
		const server = await MongoMemoryServer.create({
			instance: { ip: "127.0.0.1" },
		});
		return {
			stop: () => server.stop().then(() => undefined),
			uri: server.getUri("alchemy-test"),
		};
	} catch (error) {
		return unavailable(error);
	}
}
