import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
	type GameRuntimeConfig,
	GameRuntimeConfigSchema,
} from "@alchemy/shared/protocol";
import { STARTS_PAUSED_MESSAGE } from "@alchemy/shared/starts-paused";
import { UNRESPONSIVE_FAILED_CHECKS } from "@alchemy/shared/unresponsive";
import { GameManager } from "../src/game";
import { persistState } from "../src/game-files";
import type {
	GameHandle,
	RuntimeDriver,
	RuntimeUsage,
} from "../src/runtime/types";
import { ZERO_USAGE } from "../src/runtime/types";
import { tempDir, waitFor } from "./helpers";

/**
 * Security G1: while the control plane pauses starts (`startsPaused` in
 * the runtime config of the welcome and of `config.apply`), the agent
 * starts nothing by itself: no autostart, no crash restart, no restart of
 * a hung game and no restart for a config change. What it already runs
 * keeps running.
 */

const OPEN: GameRuntimeConfig = GameRuntimeConfigSchema.parse({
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
	unresponsive: {
		action: "restart",
		failedChecks: UNRESPONSIVE_FAILED_CHECKS,
		windowMs: 60_000,
	},
});

/** The same config as the control plane sends it while paused. */
const PAUSED: GameRuntimeConfig = {
	...OPEN,
	autoStart: false,
	startsPaused: true,
};

/** A runtime whose game runs until it is stopped or `exit` ends it. */
class StubDriver implements RuntimeDriver {
	readonly kind = "process" as const;
	launches = 0;
	private exitCurrent: (code: number | null) => void = () => undefined;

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
		this.exitCurrent = exit;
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

	/** The game ends by itself (a crash, or its own stop command). */
	exit(code: number): void {
		this.exitCurrent(code);
	}

	remove(): Promise<void> {
		return Promise.resolve();
	}

	usage(): Promise<RuntimeUsage> {
		return Promise.resolve(ZERO_USAGE);
	}
}

describe("starts paused: the agent starts nothing by itself", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;

	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(async () => {
		await cleanup();
	});

	function manager(driver: StubDriver, crashRestartDelayMs = 1) {
		return new GameManager({
			dataDir: join(dir, "data"),
			driver,
			emit: () => undefined,
			stateDir: join(dir, "state"),
			timings: { crashRestartDelayMs },
		});
	}

	/** A manager whose game runs, then hears that starts are paused. */
	async function runningThenPaused(driver: StubDriver, delayMs = 1) {
		const game = manager(driver, delayMs);
		await game.onWelcome(OPEN);
		await waitFor(() => game.state === "running");
		await game.onWelcome(PAUSED);
		return game;
	}

	test("no autostart on a paused welcome; the next open welcome starts it", async () => {
		const driver = new StubDriver();
		const game = manager(driver);
		await game.onWelcome(PAUSED);
		expect(driver.launches).toBe(0);
		expect(game.startsPaused).toBe(true);
		await game.onWelcome(OPEN);
		await waitFor(() => game.state === "running");
		expect(driver.launches).toBe(1);
		await game.stop();
	});

	test("the flag alone stops an autostart (autoStart still true)", async () => {
		const driver = new StubDriver();
		const game = manager(driver);
		await game.onWelcome({ ...OPEN, startsPaused: true });
		expect(driver.launches).toBe(0);
	});

	test("an agent restarted while paused does not autostart from its saved config", async () => {
		const first = new StubDriver();
		await manager(first).onWelcome(PAUSED);
		const driver = new StubDriver();
		const game = manager(driver);
		await game.init();
		expect(game.config?.startsPaused).toBe(true);
		expect(driver.launches).toBe(0);
	});

	test("F1: a saved config without the key does not autostart on boot; the first welcome decides", async () => {
		// Saved before a pause that began while this agent was offline.
		await persistState(join(dir, "state"), {
			config: OPEN,
			desiredRunning: true,
		});
		const driver = new StubDriver();
		const game = manager(driver);
		await game.init();
		expect(driver.launches).toBe(0);
		expect(game.state).toBe("stopped");
		await game.onWelcome(PAUSED);
		expect(driver.launches).toBe(0);
		await game.onWelcome(OPEN);
		await waitFor(() => game.state === "running");
		expect(driver.launches).toBe(1);
		await game.stop();
	});

	test("F1: a saved config that says not paused autostarts on boot", async () => {
		await persistState(join(dir, "state"), {
			config: { ...OPEN, startsPaused: false },
			desiredRunning: true,
		});
		const driver = new StubDriver();
		const game = manager(driver);
		await game.init();
		await waitFor(() => game.state === "running");
		expect(driver.launches).toBe(1);
		await game.stop();
	});

	test("a running game stays up when the pause arrives", async () => {
		const driver = new StubDriver();
		const game = await runningThenPaused(driver);
		expect(game.state).toBe("running");
		expect(driver.launches).toBe(1);
		await game.stop();
	});

	for (const [name, code] of [
		["a crash", 1],
		["the game's own stop command", 0],
	] as const) {
		test(`${name} while paused is not restarted`, async () => {
			const driver = new StubDriver();
			const game = await runningThenPaused(driver);
			driver.exit(code);
			await waitFor(() => game.state === "crashed");
			expect(game.restartPending).toBe(false);
			expect(driver.launches).toBe(1);
			expect(game.console.history(20).join("\n")).toContain(
				`${STARTS_PAUSED_MESSAGE}; not restarting.`
			);
		});
	}

	test("a crash restart already scheduled is dropped when the pause arrives", async () => {
		const driver = new StubDriver();
		const game = manager(driver, 60_000);
		await game.onWelcome(OPEN);
		await waitFor(() => game.state === "running");
		driver.exit(1);
		await waitFor(() => game.restartPending);
		await game.onWelcome(PAUSED);
		expect(game.restartPending).toBe(false);
		expect(driver.launches).toBe(1);
	});

	test("a hung game is not restarted while paused", async () => {
		const driver = new StubDriver();
		const game = await runningThenPaused(driver);
		let decided = false;
		expect(
			await game.restartUnresponsive(() => {
				decided = true;
			})
		).toBe(false);
		expect(decided).toBe(false);
		expect(driver.launches).toBe(1);
		await game.stop();
	});

	test("a config with restart is saved but does not restart the game while paused", async () => {
		const driver = new StubDriver();
		const game = await runningThenPaused(driver);
		await game.applyConfig({ ...PAUSED, memoryLimitMb: 2048 }, true);
		expect(game.config?.memoryLimitMb).toBe(2048);
		expect(game.state).toBe("running");
		expect(driver.launches).toBe(1);
		await game.stop();
	});

	test("switch off: a crash is restarted as before", async () => {
		const driver = new StubDriver();
		const game = manager(driver);
		await game.onWelcome(OPEN);
		await waitFor(() => game.state === "running");
		driver.exit(1);
		await waitFor(() => driver.launches === 2 && game.state === "running");
		await game.stop();
	});
});
