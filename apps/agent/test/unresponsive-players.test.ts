import {
	afterEach,
	beforeEach,
	describe,
	expect,
	setSystemTime,
	test,
} from "bun:test";
import { GAMES, gameContainerLimits } from "@alchemy/shared/games";
import {
	type GameRuntimeConfig,
	GameRuntimeConfigSchema,
	type PowerState,
} from "@alchemy/shared/protocol";
import type { UnresponsiveEvent } from "@alchemy/shared/unresponsive";

import { ConsoleBuffer } from "../src/console";
import { FakeRoster } from "../src/dev/fake-players";
import { PlayerTracker } from "../src/players";
import type { RuntimeExecResult } from "../src/runtime/types";
import { UnresponsiveDetector } from "../src/unresponsive";
import { tempDir } from "./helpers";

/**
 * Hung server detection against the real PlayerTracker (verify-B: the
 * detector tests used a fake snapshot): a Java server that stops reading
 * its console makes the tracker's poll unsupported, which the detector
 * counts as failed checks; an answer ends the incident. The clock is set
 * with setSystemTime, so nothing waits.
 */

const java = GAMES["minecraft-java"];
const START = Date.parse("2026-12-01T12:00:00Z");
const POLL_MS = 30_000;

const config: GameRuntimeConfig = {
	...GameRuntimeConfigSchema.parse({
		autoStart: true,
		container: gameContainerLimits(java),
		cpuLimit: 2,
		dataMountPath: java.dataMountPath,
		env: {},
		fileOwner: java.fileOwner,
		gameId: java.id,
		image: java.image,
		memoryLimitMb: 4096,
		ports: [],
		query: java.query,
		startedPattern: java.startedPattern,
		stopCommand: java.stopCommand,
	}),
	unresponsive: { action: "notify", failedChecks: 3, windowMs: 2 * POLL_MS },
};

describe("UnresponsiveDetector with the PlayerTracker", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;
	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(async () => {
		setSystemTime();
		await cleanup();
	});

	test("a game that stops reading its console is reported, then its answer ends it", async () => {
		const roster = new FakeRoster({ dir, flavor: "java", maxPlayers: 20 });
		roster.load();
		const consoleBuffer = new ConsoleBuffer(() => undefined);
		let hung = false;
		const game = {
			console: consoleBuffer,
			sendCommand: (command: string) => {
				if (hung) {
					return Promise.reject(new Error("the game does not read stdin"));
				}
				queueMicrotask(() => {
					for (const line of roster.handle(command) ?? []) {
						consoleBuffer.push(line.text);
					}
				});
				return Promise.resolve();
			},
			state: "running" as PowerState,
		};
		const tracker = new PlayerTracker({
			cacheMs: 0,
			config: () => config,
			emit: () => undefined,
			game,
			runtime: {
				exec: (): Promise<RuntimeExecResult> =>
					Promise.reject(new Error("no rcon-cli")),
				kind: "process",
			},
		});
		const events: UnresponsiveEvent[] = [];
		const detector = new UnresponsiveDetector({
			config: () => config,
			emit: (event) => events.push(event),
			graceMs: 0,
			paused: () => false,
			restart: () => Promise.resolve(false),
			snapshot: () => tracker.latest,
			state: () => "running",
		});
		let now = START;
		const poll = async () => {
			now += POLL_MS;
			setSystemTime(new Date(now));
			await tracker.list();
			detector.tick();
		};
		setSystemTime(new Date(now));
		detector.observe({ event: "state", state: "running" });
		await poll();
		expect(tracker.latest?.supported).toBe(true);

		hung = true;
		await poll();
		await poll();
		expect(events).toEqual([]);
		await poll();
		expect(tracker.latest?.supported).toBe(false);
		expect(events).toEqual([
			{
				event: "unresponsive",
				failedChecks: 3,
				outcome: "notified",
				phase: "detected",
				unansweredMs: 2 * POLL_MS,
			},
		]);

		hung = false;
		await poll();
		expect(events[1]).toMatchObject({ phase: "recovered" });
	});
});
