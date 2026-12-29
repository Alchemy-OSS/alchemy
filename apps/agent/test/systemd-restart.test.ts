import { expect, test } from "bun:test";
import { join } from "node:path";
import {
	type GameRuntimeConfig,
	GameRuntimeConfigSchema,
} from "@alchemy/shared/protocol";
import { GameManager } from "../src/game";
import { SystemdDriver } from "../src/runtime/systemd";
import { tempDir } from "./helpers";

/**
 * Alchemy-OSS/alchemy#55: a restart asked in the panel stops and starts the
 * operator's own unit, once each, through systemd.
 */

const CONFIG: GameRuntimeConfig = GameRuntimeConfigSchema.parse({
	autoStart: false,
	cpuLimit: 1,
	dataMountPath: "/home/steam/tf-dedicated",
	env: {},
	fileOwner: "1001:1001",
	gameId: "tf2",
	image: "adopted",
	memoryLimitMb: 0,
	ports: [{ port: 27_015, protocol: "udp" }],
	query: "a2s",
	startedPattern: "",
	stopCommand: "",
});

test("a restart stops and starts the adopted unit once", async () => {
	const { cleanup, dir } = await tempDir();
	let state = "active";
	const changes: string[] = [];
	const driver = new SystemdDriver({
		consoleFifo: null,
		follow: () => () => undefined,
		readText: () => Promise.resolve(""),
		run: (args) => {
			const verb = args[1] ?? "";
			if (verb === "start" || verb === "stop") {
				state = verb === "start" ? "active" : "inactive";
				changes.push(verb);
			}
			return Promise.resolve({
				code: 0,
				stderr: "",
				stdout: [
					`ActiveState=${state}`,
					"LoadState=loaded",
					"Result=success",
					"ExecMainStatus=0",
					"ControlGroup=/system.slice/game-test.service",
				].join("\n"),
				timedOut: false,
			});
		},
		timings: { downGraceMs: 30, pollMs: 5 },
		unit: "game-test.service",
	});
	const game = new GameManager({
		dataDir: join(dir, "data"),
		driver,
		emit: () => undefined,
		stateDir: join(dir, "state"),
		timings: { crashRestartDelayMs: 1, startedFallbackMs: 1 },
	});
	try {
		await game.onWelcome(CONFIG);
		expect(game.isRunning).toBe(true);
		await game.restart();
		expect(changes).toEqual(["stop", "start"]);
		expect(state).toBe("active");
		expect(game.isRunning).toBe(true);
	} finally {
		await game.shutdown();
		await cleanup();
	}
});
