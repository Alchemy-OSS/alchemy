import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	CRASH_REPORT_MAX_AGE_MS,
	CRASH_REPORT_MAX_BYTES,
} from "@alchemy/shared/crashes";
import type { AgentEvent, GameRuntimeConfig } from "@alchemy/shared/protocol";
import { AGENT_ENV_KEYS } from "../src/config";
import { findCrashReport } from "../src/crash-report";
import { GameManager } from "../src/game";
import { PlayerTracker } from "../src/players";
import type {
	GameHandle,
	RuntimeDriver,
	RuntimeUsage,
} from "../src/runtime/types";
import { OWNER, rootTestMode, tempDir, waitFor } from "./helpers";

let dir = "";
let cleanup: () => Promise<void> = async () => undefined;

beforeEach(async () => {
	({ cleanup, dir } = await tempDir());
});
afterEach(async () => {
	await cleanup();
});

async function crashFile(
	rel: string,
	content: string,
	ageMs = 0
): Promise<string> {
	const file = join(dir, rel);
	await mkdir(join(file, ".."), { recursive: true });
	await writeFile(file, content);
	const at = new Date(Date.now() - ageMs);
	await utimes(file, at, at);
	return file;
}

describe("crash report (v7 P1)", () => {
	test("the newest fresh file wins, across both dirs", async () => {
		await crashFile("crash-reports/crash-old.txt", "older", 60_000);
		await crashFile("hs_err_pid42.log", "jvm crash", 1000);
		await crashFile("crash-reports/crash-new-server.txt", "newest");
		await crashFile("crash-reports/notes.txt", "not a crash report");
		expect(await findCrashReport({ dataDir: dir, owner: null })).toEqual({
			excerpt: "newest",
			path: "crash-reports/crash-new-server.txt",
			truncated: false,
		});
	});

	test("a file older than the window is ignored; no file gives null", async () => {
		expect(await findCrashReport({ dataDir: dir, owner: null })).toBeNull();
		await crashFile(
			"crash-reports/crash-stale.txt",
			"old crash",
			CRASH_REPORT_MAX_AGE_MS + 60_000
		);
		expect(await findCrashReport({ dataDir: dir, owner: null })).toBeNull();
	});

	test("reads at most 64 KiB from the head and flags truncation", async () => {
		const head = "a".repeat(CRASH_REPORT_MAX_BYTES - 1);
		// A two-byte character cut at the cap is dropped, never mangled.
		await crashFile(
			"crash-reports/crash-big.txt",
			`${head}é${"b".repeat(100)}`
		);
		const report = await findCrashReport({ dataDir: dir, owner: null });
		expect(report?.truncated).toBe(true);
		expect(report?.excerpt).toBe(head);
	});

	test("symlinks out of the data dir are never followed", async () => {
		const outside = await tempDir("agent-outside-");
		try {
			await writeFile(join(outside.dir, "crash-secret.txt"), "secret");
			await writeFile(join(outside.dir, "hs_err_pid1.log"), "secret");
			// The crash-reports dir itself is a symlink out of the data dir.
			await symlink(outside.dir, join(dir, "crash-reports"));
			// A crash-named symlink in the data root.
			await symlink(
				join(outside.dir, "hs_err_pid1.log"),
				join(dir, "hs_err_pid7.log")
			);
			expect(await findCrashReport({ dataDir: dir, owner: null })).toBeNull();
		} finally {
			await outside.cleanup();
		}
	});

	test("never waits past the timeout", async () => {
		await crashFile("crash-reports/crash-x.txt", "x");
		const started = Date.now();
		expect(
			await findCrashReport({ dataDir: dir, owner: null, timeoutMs: 0 })
		).toBeNull();
		expect(Date.now() - started).toBeLessThan(1000);
	});

	test.if(rootTestMode())(
		"reads as the game's file owner (root only)",
		async () => {
			await chmod(dir, 0o755);
			const file = await crashFile("crash-reports/crash-owned.txt", "owned");
			await chmod(join(dir, "crash-reports"), 0o755);
			expect(
				(await findCrashReport({ dataDir: dir, owner: OWNER }))?.excerpt
			).toBe("owned");
			// Unreadable for uid 1000: no report (and no error).
			await chmod(file, 0o600);
			expect(await findCrashReport({ dataDir: dir, owner: OWNER })).toBeNull();
		}
	);
});

const ZERO_USAGE: RuntimeUsage = {
	cpuPercent: 0,
	memoryBytes: 0,
	memoryLimitBytes: 0,
};

/** A driver whose game exits with code 1 right after launch. */
class CrashingDriver implements RuntimeDriver {
	readonly kind = "process" as const;
	attach(): Promise<GameHandle | null> {
		return Promise.resolve(null);
	}
	exec(): Promise<{ code: number; stderr: string; stdout: string }> {
		return Promise.resolve({ code: 0, stderr: "", stdout: "" });
	}
	install(): Promise<void> {
		return Promise.resolve();
	}
	launch(): Promise<GameHandle> {
		const exited = Promise.resolve(1);
		return Promise.resolve({
			exited,
			kill: () => Promise.resolve(),
			pid: undefined,
			terminate: () => Promise.resolve(),
			write: () => Promise.resolve(),
		} as unknown as GameHandle);
	}
	remove(): Promise<void> {
		return Promise.resolve();
	}
	usage(): Promise<RuntimeUsage> {
		return Promise.resolve(ZERO_USAGE);
	}
}

function crashConfig(): GameRuntimeConfig {
	return {
		autoStart: false,
		container: { capAdd: [], pidsLimit: 2048 },
		cpuLimit: 1,
		dataMountPath: "/data",
		env: {},
		fileOwner: "1000:1000",
		gameId: "tf2",
		image: "x",
		memoryLimitMb: 1024,
		ports: [],
		query: "none",
		startedPattern: "never",
		stopCommand: "quit",
	};
}

describe("GameManager crash report on the state event (v7 P1)", () => {
	test("attaches the report to `crashed` and keeps later events in order", async () => {
		const events: AgentEvent[] = [];
		let release: () => void = () => undefined;
		const game = new GameManager({
			crashReport: () =>
				new Promise((resolve) => {
					release = () =>
						resolve({ excerpt: "boom", path: "crash-1.txt", truncated: false });
				}),
			dataDir: dir,
			driver: new CrashingDriver(),
			emit: (event) => events.push(event),
			stateDir: join(dir, "state"),
			timings: { crashRestartDelayMs: 60_000 },
		});
		const states = () =>
			events.flatMap((event) => (event.event === "state" ? [event] : []));
		await game.applyConfig(crashConfig(), false);
		await game.start();
		await waitFor(() => game.state === "crashed");
		// The crashed event waits for the lookup; a later state waits behind it.
		await game.kill();
		expect(game.state).toBe("stopped");
		expect(states().map((event) => event.state)).toEqual([
			"installing",
			"starting",
		]);
		release();
		await game.settled();
		expect(states().slice(2)).toEqual([
			{
				crashReport: { excerpt: "boom", path: "crash-1.txt", truncated: false },
				event: "state",
				reason: "Game exited unexpectedly (exit code 1)",
				state: "crashed",
			},
			{ event: "state", state: "stopped" },
		]);
	});

	test("no report: the crashed event has no crashReport field", async () => {
		const events: AgentEvent[] = [];
		const game = new GameManager({
			crashReport: () => Promise.resolve(null),
			dataDir: dir,
			driver: new CrashingDriver(),
			emit: (event) => events.push(event),
			stateDir: join(dir, "state"),
			timings: { crashRestartDelayMs: 60_000 },
		});
		await game.applyConfig(crashConfig(), false);
		await game.start();
		await waitFor(() => game.state === "crashed");
		await game.settled();
		const crashed = events.find(
			(event) => event.event === "state" && event.state === "crashed"
		);
		expect(crashed).toBeDefined();
		expect(crashed && "crashReport" in crashed).toBe(false);
		await game.kill();
	});
});

describe("AGENT_ENV_KEYS (v7 M14)", () => {
	test("lists every variable parseAgentConfig reads", () => {
		expect([...AGENT_ENV_KEYS].sort()).toEqual([
			"AGENT_ALLOW_INSECURE_BACKUP_URLS",
			"AGENT_BACKUP_DIR",
			"AGENT_CONTROL_PLANE_URL",
			"AGENT_DATA_DIR",
			"AGENT_E2E_PID_FILE",
			"AGENT_HIDDEN_NAMES",
			"AGENT_LOG_LEVEL",
			"AGENT_METADATA_URL",
			"AGENT_PROCESS_COMMAND",
			"AGENT_QUERY_HOST",
			"AGENT_REQUIRE_IMAGE_DIGEST",
			"AGENT_ROLE",
			"AGENT_RUNTIME",
			"AGENT_SERVER_ID",
			"AGENT_SFTP_HOST_KEY_DIR",
			"AGENT_STATE_DIR",
			"AGENT_STATS_INTERVAL_MS",
			"AGENT_SYSTEMD_CONSOLE",
			"AGENT_SYSTEMD_UNIT",
			"AGENT_TOKEN",
			"NODE_ENV",
		]);
	});
});

describe("players cache invalidation", () => {
	test("a console command makes the next list query the game", async () => {
		let queries = 0;
		const tracker = new PlayerTracker({
			cacheMs: 60_000,
			config: () => null,
			emit: () => undefined,
			game: {
				console: {} as never,
				sendCommand: () => Promise.resolve(),
				state: "stopped",
			} as never,
			runtime: { exec: () => Promise.reject(new Error("x")), kind: "process" },
		});
		const list = async () => {
			queries += 1;
			return await tracker.list();
		};
		const first = await list();
		expect(await tracker.list()).toBe(first);
		tracker.invalidate();
		const second = await list();
		expect(second).not.toBe(first);
		expect(await tracker.list()).toBe(second);
		expect(queries).toBe(2);
	});
});
