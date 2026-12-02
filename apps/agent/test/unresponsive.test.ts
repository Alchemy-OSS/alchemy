import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { MAX_CRASH_RESTARTS } from "@alchemy/shared/crash-loop";
import type { PlayersSnapshot } from "@alchemy/shared/players";
import {
	type AgentEvent,
	type GameRuntimeConfig,
	GameRuntimeConfigSchema,
	type PowerState,
} from "@alchemy/shared/protocol";
import {
	UNRESPONSIVE_FAILED_CHECKS,
	UNRESPONSIVE_STARTUP_GRACE_MS,
	UNRESPONSIVE_WINDOW_MS,
	type UnresponsiveEvent,
} from "@alchemy/shared/unresponsive";
import { GameManager } from "../src/game";
import type {
	GameHandle,
	RuntimeDriver,
	RuntimeUsage,
} from "../src/runtime/types";
import { ZERO_USAGE } from "../src/runtime/types";
import {
	type RestartDecision,
	UnresponsiveDetector,
} from "../src/unresponsive";
import { tempDir, waitFor } from "./helpers";

const POLL_MS = 30_000;

const BASE_CONFIG = GameRuntimeConfigSchema.parse({
	autoStart: true,
	cpuLimit: 1,
	dataMountPath: "/data",
	env: {},
	fileOwner: "1000:1000",
	gameId: "minecraft-java",
	image: "itzg/minecraft-server",
	memoryLimitMb: 1024,
	ports: [{ port: 25_565, protocol: "tcp" }],
	query: "minecraft",
	startedPattern: "Done",
	stopCommand: "stop",
});

const notifyConfig: GameRuntimeConfig = {
	...BASE_CONFIG,
	unresponsive: {
		action: "notify",
		failedChecks: UNRESPONSIVE_FAILED_CHECKS,
		windowMs: UNRESPONSIVE_WINDOW_MS,
	},
};

const restartConfig: GameRuntimeConfig = {
	...BASE_CONFIG,
	unresponsive: {
		action: "restart",
		failedChecks: UNRESPONSIVE_FAILED_CHECKS,
		windowMs: UNRESPONSIVE_WINDOW_MS,
	},
};

function snapshot(supported: boolean, fetchedAt: number): PlayersSnapshot {
	return {
		fetchedAt,
		max: supported ? 20 : 0,
		online: 0,
		players: [],
		source: supported ? "rcon" : "none",
		supported,
	};
}

interface Harness {
	clock: { now: number };
	config: GameRuntimeConfig | null;
	detector: UnresponsiveDetector;
	events: UnresponsiveEvent[];
	paused: boolean;
	/** Poll at the current time and judge it. */
	poll: (supported: boolean) => void;
	restartAnswer: RestartDecision | null;
	restarts: number;
	state: PowerState;
}

function harness(config: GameRuntimeConfig | null = notifyConfig): Harness {
	let latest: PlayersSnapshot | null = null;
	const h: Harness = {
		clock: { now: 1_000_000 },
		config,
		detector: undefined as unknown as UnresponsiveDetector,
		events: [],
		paused: false,
		poll: (supported) => {
			latest = snapshot(supported, h.clock.now);
			h.detector.tick();
		},
		restartAnswer: "restarting",
		restarts: 0,
		state: "running",
	};
	h.detector = new UnresponsiveDetector({
		config: () => h.config,
		emit: (event) => h.events.push(event),
		now: () => h.clock.now,
		paused: () => h.paused,
		restart: (decide) => {
			h.restarts += 1;
			if (h.restartAnswer) {
				decide(h.restartAnswer);
			}
			return Promise.resolve(h.restartAnswer === "restarting");
		},
		snapshot: () => latest,
		state: () => h.state,
	});
	return h;
}

/** Start a run, answer once, and move past the start-up grace. */
function runningAndAnswered(h: Harness): void {
	h.detector.observe({ event: "state", state: "running" });
	h.clock.now += POLL_MS;
	h.poll(true);
	h.clock.now += UNRESPONSIVE_STARTUP_GRACE_MS;
	h.poll(true);
}

/** `count` unanswered polls, POLL_MS apart. */
function failPolls(h: Harness, count: number): void {
	for (let i = 0; i < count; i += 1) {
		h.clock.now += POLL_MS;
		h.poll(false);
	}
}

describe("UnresponsiveDetector", () => {
	test("reports once after N failed checks over the window, then recovery", () => {
		const h = harness();
		runningAndAnswered(h);
		failPolls(h, UNRESPONSIVE_FAILED_CHECKS - 1);
		expect(h.events).toEqual([]);
		failPolls(h, 1);
		expect(h.events).toEqual([
			{
				event: "unresponsive",
				failedChecks: UNRESPONSIVE_FAILED_CHECKS,
				outcome: "notified",
				phase: "detected",
				unansweredMs: (UNRESPONSIVE_FAILED_CHECKS - 1) * POLL_MS,
			},
		]);
		// Still hung: no second report.
		failPolls(h, 10);
		expect(h.events).toHaveLength(1);
		h.clock.now += POLL_MS;
		h.poll(true);
		expect(h.events[1]).toMatchObject({
			event: "unresponsive",
			phase: "recovered",
		});
		expect(h.restarts).toBe(0);
	});

	test("the failed checks must also span the window", () => {
		const h = harness();
		runningAndAnswered(h);
		for (let i = 0; i < UNRESPONSIVE_FAILED_CHECKS + 2; i += 1) {
			h.clock.now += 1000;
			h.poll(false);
		}
		expect(h.events).toEqual([]);
		h.clock.now += UNRESPONSIVE_WINDOW_MS;
		h.poll(false);
		expect(h.events).toHaveLength(1);
	});

	test("one answer in between starts the count again", () => {
		const h = harness();
		runningAndAnswered(h);
		failPolls(h, UNRESPONSIVE_FAILED_CHECKS - 1);
		h.clock.now += POLL_MS;
		h.poll(true);
		failPolls(h, UNRESPONSIVE_FAILED_CHECKS - 1);
		expect(h.events).toEqual([]);
		expect(h.detector.failedChecks).toBe(UNRESPONSIVE_FAILED_CHECKS - 1);
	});

	test("a game that never answered (no player list) is never judged", () => {
		const h = harness();
		h.detector.observe({ event: "state", state: "running" });
		h.clock.now += UNRESPONSIVE_STARTUP_GRACE_MS;
		failPolls(h, 50);
		expect(h.events).toEqual([]);
		expect(h.detector.failedChecks).toBe(0);
	});

	test("nothing counts during the start-up grace", () => {
		const h = harness();
		h.detector.observe({ event: "state", state: "running" });
		h.clock.now += POLL_MS;
		h.poll(true);
		failPolls(h, Math.floor(UNRESPONSIVE_STARTUP_GRACE_MS / POLL_MS) - 2);
		expect(h.detector.failedChecks).toBe(0);
		expect(h.events).toEqual([]);
	});

	test("nothing counts while a backup runs", () => {
		const h = harness();
		runningAndAnswered(h);
		const backup = {
			createdAt: h.clock.now,
			id: "bk_1",
			name: "Nightly",
			sizeBytes: 0,
		};
		h.detector.observe({
			backup: { ...backup, status: "creating" },
			event: "backup",
		});
		failPolls(h, UNRESPONSIVE_FAILED_CHECKS * 3);
		expect(h.events).toEqual([]);
		expect(h.detector.failedChecks).toBe(0);
		h.detector.observe({
			backup: { ...backup, sizeBytes: 10, status: "ready" },
			event: "backup",
		});
		failPolls(h, UNRESPONSIVE_FAILED_CHECKS);
		expect(h.events).toHaveLength(1);
	});

	test("nothing counts while the host shuts down (sleep)", () => {
		const h = harness();
		runningAndAnswered(h);
		h.paused = true;
		failPolls(h, UNRESPONSIVE_FAILED_CHECKS * 3);
		expect(h.events).toEqual([]);
	});

	test("nothing counts while installing, starting or stopping", () => {
		const h = harness();
		runningAndAnswered(h);
		for (const state of ["installing", "starting", "stopping"] as const) {
			h.state = state;
			failPolls(h, UNRESPONSIVE_FAILED_CHECKS * 2);
		}
		expect(h.events).toEqual([]);
		// A new run must answer and pass the grace again.
		h.state = "running";
		h.detector.observe({ event: "state", state: "running" });
		failPolls(h, UNRESPONSIVE_FAILED_CHECKS * 2);
		expect(h.events).toEqual([]);
	});

	test("setting off (no runtime field): no detection", () => {
		const h = harness(BASE_CONFIG);
		runningAndAnswered(h);
		failPolls(h, UNRESPONSIVE_FAILED_CHECKS * 3);
		expect(h.events).toEqual([]);
	});

	test("setting restart: restarts and reports restarting", async () => {
		const h = harness(restartConfig);
		runningAndAnswered(h);
		failPolls(h, UNRESPONSIVE_FAILED_CHECKS);
		expect(h.restarts).toBe(1);
		expect(h.events).toEqual([
			expect.objectContaining({ outcome: "restarting", phase: "detected" }),
		]);
		// While the restart runs, polls do not count.
		await Promise.resolve();
		h.detector.observe({ event: "state", state: "stopping" });
		h.state = "stopping";
		failPolls(h, UNRESPONSIVE_FAILED_CHECKS);
		expect(h.restarts).toBe(1);
	});

	test("crash-loop limit: not restarted, reported once, recovery reported", async () => {
		const h = harness(restartConfig);
		h.restartAnswer = "restart_limit";
		runningAndAnswered(h);
		failPolls(h, UNRESPONSIVE_FAILED_CHECKS);
		await new Promise((resolve) => setTimeout(resolve, 0));
		failPolls(h, UNRESPONSIVE_FAILED_CHECKS + 5);
		expect(h.restarts).toBe(1);
		expect(h.events).toEqual([
			expect.objectContaining({ outcome: "restart_limit", phase: "detected" }),
		]);
		h.clock.now += POLL_MS;
		h.poll(true);
		expect(h.events[1]).toMatchObject({ phase: "recovered" });
	});

	test("a busy or stopped game is judged again from scratch", async () => {
		const h = harness(restartConfig);
		h.restartAnswer = null;
		runningAndAnswered(h);
		failPolls(h, UNRESPONSIVE_FAILED_CHECKS);
		expect(h.restarts).toBe(1);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(h.events).toEqual([]);
		expect(h.detector.failedChecks).toBe(0);
	});

	test("the same poll is judged once", () => {
		const h = harness();
		runningAndAnswered(h);
		h.clock.now += POLL_MS;
		h.poll(false);
		h.detector.tick();
		h.detector.tick();
		expect(h.detector.failedChecks).toBe(1);
	});
});

/** A runtime whose game runs until it is stopped. */
class StubDriver implements RuntimeDriver {
	readonly kind = "process" as const;
	launches = 0;

	attach(): Promise<GameHandle | null> {
		return Promise.resolve(null);
	}

	exec(): Promise<never> {
		return Promise.reject(new Error("unsupported"));
	}

	install(): Promise<void> {
		return Promise.resolve();
	}

	launch(_config: GameRuntimeConfig, onLine: (line: string) => void) {
		this.launches += 1;
		let exit: (code: number | null) => void = () => undefined;
		const exited = new Promise<number | null>((resolve) => {
			exit = resolve;
		});
		queueMicrotask(() => onLine("Done"));
		const stop = () => {
			exit(0);
			return Promise.resolve();
		};
		return Promise.resolve<GameHandle>({
			exited,
			kill: stop,
			pid: null,
			terminate: stop,
			write: (line: string) => (line === "stop" ? stop() : Promise.resolve()),
		});
	}

	remove(): Promise<void> {
		return Promise.resolve();
	}

	usage(): Promise<RuntimeUsage> {
		return Promise.resolve(ZERO_USAGE);
	}
}

describe("GameManager.restartUnresponsive", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;

	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(async () => {
		await cleanup();
	});

	function manager(driver: StubDriver, events: AgentEvent[] = []) {
		return new GameManager({
			dataDir: join(dir, "data"),
			driver,
			emit: (event) => events.push(event),
			stateDir: join(dir, "state"),
			timings: { crashRestartDelayMs: 1 },
		});
	}

	test("restarts a running game and counts toward the crash-loop limit", async () => {
		const driver = new StubDriver();
		const events: AgentEvent[] = [];
		const game = manager(driver, events);
		await game.onWelcome(restartConfig);
		await waitFor(() => game.state === "running");
		const decisions: string[] = [];
		for (let i = 0; i < MAX_CRASH_RESTARTS; i += 1) {
			expect(
				await game.restartUnresponsive((outcome) => decisions.push(outcome))
			).toBe(true);
			await waitFor(() => game.state === "running");
		}
		expect(driver.launches).toBe(MAX_CRASH_RESTARTS + 1);
		// The limit is reached: no more restarts.
		expect(
			await game.restartUnresponsive((outcome) => decisions.push(outcome))
		).toBe(false);
		expect(driver.launches).toBe(MAX_CRASH_RESTARTS + 1);
		expect(decisions).toEqual([
			...Array.from({ length: MAX_CRASH_RESTARTS }, () => "restarting"),
			"restart_limit",
		]);
		// A planned stop, never reported as a crash.
		expect(
			events.some(
				(event) => event.event === "state" && event.state === "crashed"
			)
		).toBe(false);
		expect(game.console.history(50).join("\n")).toContain(
			"Not responding; restarting (attempt 1/3)"
		);
		await game.stop();
	});

	test("a user start clears the count, like after a crash loop", async () => {
		const driver = new StubDriver();
		const game = manager(driver);
		await game.onWelcome(restartConfig);
		await waitFor(() => game.state === "running");
		for (let i = 0; i < MAX_CRASH_RESTARTS; i += 1) {
			await game.restartUnresponsive(() => undefined);
			await waitFor(() => game.state === "running");
		}
		await game.restart();
		await waitFor(() => game.state === "running");
		expect(await game.restartUnresponsive(() => undefined)).toBe(true);
		await waitFor(() => game.state === "running");
		await game.stop();
	});

	test("does nothing when the game is not running or busy", async () => {
		const driver = new StubDriver();
		const game = manager(driver);
		let decided = false;
		expect(
			await game.restartUnresponsive(() => {
				decided = true;
			})
		).toBe(false);
		await game.onWelcome(restartConfig);
		await waitFor(() => game.state === "running");
		let release: () => void = () => undefined;
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		const locked = game.exclusive(() => held);
		expect(
			await game.restartUnresponsive(() => {
				decided = true;
			})
		).toBe(false);
		release();
		await locked;
		expect(decided).toBe(false);
		expect(driver.launches).toBe(1);
		await game.stop();
	});
});
