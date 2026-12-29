import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { planMultipartParts } from "@alchemy/shared/backups-offsite";
import type { AgentEvent, Backup } from "@alchemy/shared/protocol";
import type { Server } from "bun";

import { BackupManager } from "../src/backups";
import { AgentError } from "../src/errors";
import type { GameManager } from "../src/game";
import { setHiddenNames } from "../src/paths";
import { tempDir, waitFor } from "./helpers";

/** #89: a backup made before the protected file names were set. */

const GIB = 1024 ** 3;

let base = "";
let dataDir = "";
let cleanup: () => Promise<void> = async () => undefined;
let events: AgentEvent[] = [];
let storage: Server<unknown> | null = null;
let puts = 0;

const stoppedGame = {
	config: null,
	exclusive: async <T>(
		fn: (ops: {
			start: () => Promise<void>;
			stop: () => Promise<void>;
		}) => Promise<T>
	) => await fn({ start: async () => undefined, stop: async () => undefined }),
	isRunning: false,
	systemLine: () => undefined,
} as unknown as GameManager;

const manager = () =>
	new BackupManager({
		allowInsecureTransfers: true,
		backupDir: join(base, "backups"),
		dataDir,
		diskUsage: async () => ({
			freeBytes: 100 * GIB,
			totalBytes: 200 * GIB,
			usedBytes: 100 * GIB,
			usedPct: 50,
		}),
		emit: (event) => events.push(event),
		game: stoppedGame,
		uploadRetryBaseMs: 10,
	});

async function createReady(backups: BackupManager): Promise<Backup> {
	const { id } = await backups.create("Copy");
	const finished = () =>
		events.flatMap((event) =>
			event.event === "backup" &&
			event.backup.id === id &&
			event.backup.status !== "creating"
				? [event.backup]
				: []
		)[0];
	await waitFor(() => finished() !== undefined, { timeoutMs: 20_000 });
	const backup = finished();
	if (backup?.status !== "ready") {
		throw new Error(`backup is ${backup?.status}: ${backup?.error}`);
	}
	return backup;
}

function upload(backups: BackupManager, backup: Backup) {
	storage ??= Bun.serve({
		fetch: async (request) => {
			await request.arrayBuffer();
			puts += 1;
			return new Response(null, { headers: { ETag: '"e1"' } });
		},
		hostname: "127.0.0.1",
		port: 0,
	});
	return backups.upload({
		id: backup.id,
		partSizeBytes: planMultipartParts(backup.sizeBytes).partSizeBytes,
		parts: [{ partNumber: 1, url: `http://127.0.0.1:${storage.port}/b/k` }],
	});
}

const config = (name: string) => join(dataDir, "cfg", name);

beforeEach(async () => {
	({ cleanup, dir: base } = await tempDir());
	dataDir = join(base, "data");
	events = [];
	puts = 0;
	await mkdir(join(dataDir, "cfg"), { recursive: true });
	await writeFile(config("api.cfg"), "old key");
	await writeFile(config("server.cfg"), "old name");
});
afterEach(async () => {
	setHiddenNames([]);
	storage?.stop(true);
	storage = null;
	await cleanup();
});

// Backups run `find` and `tar`, which need a POSIX host.
describe.skipIf(process.platform === "win32")(
	"a backup older than the protected names",
	() => {
		test("is not copied offsite; one made since is", async () => {
			const backups = manager();
			const old = await createReady(backups);
			setHiddenNames(["api.cfg"]);
			const error = await upload(backups, old).catch((e: unknown) => e);
			expect(error).toBeInstanceOf(AgentError);
			expect((error as AgentError).code).toBe("unsupported");
			expect(puts).toBe(0);

			const current = await createReady(backups);
			expect((await upload(backups, current)).parts).toHaveLength(1);
			expect(puts).toBe(1);
		});

		test("is copied as before when no names are set", async () => {
			const backups = manager();
			const backup = await createReady(backups);
			expect((await upload(backups, backup)).parts).toHaveLength(1);
		});

		test("restores the other files and keeps today's protected ones", async () => {
			const backups = manager();
			const old = await createReady(backups);
			await writeFile(config("api.cfg"), "new key");
			await writeFile(config("server.cfg"), "new name");
			setHiddenNames(["api.cfg"]);
			await backups.restore(old.id);
			expect(await readFile(config("server.cfg"), "utf8")).toBe("old name");
			expect(await readFile(config("api.cfg"), "utf8")).toBe("new key");
		});
	}
);
