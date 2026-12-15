/**
 * More games: the advertised features, the stop grace
 * (`stopTimeoutSeconds`) and extra mounts. Player lists, the A2S query
 * target and the simulated game are in `more-games-players.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { lstat, mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AGENT_FEATURES } from "@alchemy/shared/agent-features";
import {
	GAME_LIST,
	GAMES,
	gameStopTimeoutSeconds,
} from "@alchemy/shared/games";
import {
	type AgentEvent,
	type GameRuntimeConfig,
	GameRuntimeConfigSchema,
	PREPARE_SHUTDOWN_TIMEOUT_MS,
} from "@alchemy/shared/protocol";
import { ADVERTISED_FEATURES } from "../src/agent";
import { AgentError } from "../src/errors";
import { GameManager } from "../src/game";
import {
	STOP_BUDGET_MS,
	STOP_COMMAND_TIMEOUT_MS,
	stopCommandWaitMs,
	TERMINATE_MARGIN_MS,
} from "../src/game-timing";
import {
	buildRunArgs,
	configHash,
	dockerStopArgs,
} from "../src/runtime/docker-args";
import {
	checkedExtraMounts,
	extraMountVolumes,
	prepareExtraMounts,
	stopTimeoutSecondsOf,
} from "../src/runtime/mounts";
import type {
	GameHandle,
	LineSink,
	RuntimeDriver,
	RuntimeExecResult,
	RuntimeUsage,
} from "../src/runtime/types";
import { ZERO_USAGE } from "../src/runtime/types";
import { configOf } from "./game-config";
import { rootTestMode, tempDir, waitFor } from "./helpers";

/** A config that skips the schema, as a faulty control plane could send it. */
function rawConfig(
	extraMounts: unknown,
	dataMountPath = "/home/gmod/server"
): GameRuntimeConfig {
	return {
		...configOf(GAMES.gmod),
		dataMountPath,
		extraMounts,
	} as GameRuntimeConfig;
}

/** The values following each occurrence of `flag`. */
function valuesOf(args: string[], flag: string): string[] {
	return args.flatMap((arg, i) => (arg === flag ? [args[i + 1] ?? ""] : []));
}

describe("advertised features", () => {
	test("the agent says it applies the stop grace and extra mounts", () => {
		expect(ADVERTISED_FEATURES).toContain("stop-timeout");
		expect(ADVERTISED_FEATURES).toContain("extra-mounts");
		for (const feature of ADVERTISED_FEATURES) {
			expect(AGENT_FEATURES).toContain(feature);
		}
	});
});

describe("stop grace in the run arguments", () => {
	test("a config without stopTimeoutSeconds keeps --stop-timeout 10", () => {
		const config = configOf(GAMES["minecraft-java"], {
			stopTimeoutSeconds: undefined,
		});
		const args = buildRunArgs(config, { dataDir: "/d", hash: "h" });
		expect(valuesOf(args, "--stop-timeout")).toEqual(["10"]);
		expect(stopTimeoutSecondsOf(config)).toBe(10);
		expect(stopTimeoutSecondsOf(null)).toBe(10);
	});

	test("every game gets its own grace as --stop-timeout", () => {
		for (const game of GAME_LIST) {
			const args = buildRunArgs(configOf(game), { dataDir: "/d", hash: "h" });
			expect(valuesOf(args, "--stop-timeout")).toEqual([
				String(gameStopTimeoutSeconds(game)),
			]);
		}
		for (const id of [
			"rust",
			"valheim",
			"palworld",
			"satisfactory",
			"project-zomboid",
		] as const) {
			expect(stopTimeoutSecondsOf(configOf(GAMES[id]))).toBe(120);
		}
		for (const id of ["gmod", "l4d2", "terraria", "tf2"] as const) {
			expect(stopTimeoutSecondsOf(configOf(GAMES[id]))).toBe(10);
		}
	});

	test("docker stop waits the same number of seconds", () => {
		expect(dockerStopArgs(120)).toEqual(["stop", "-t", "120", "alchemy-game"]);
	});

	test("a value that did not go through the schema is bounded", () => {
		const base = configOf(GAMES.rust);
		expect(stopTimeoutSecondsOf({ ...base, stopTimeoutSeconds: 100_000 })).toBe(
			150
		);
		expect(stopTimeoutSecondsOf({ ...base, stopTimeoutSeconds: 0 })).toBe(10);
		expect(stopTimeoutSecondsOf({ ...base, stopTimeoutSeconds: -5 })).toBe(10);
		expect(stopTimeoutSecondsOf({ ...base, stopTimeoutSeconds: 1.5 })).toBe(10);
	});

	test("the hash changes with the grace, but not for the default", () => {
		const base = configOf(GAMES["minecraft-java"], {
			stopTimeoutSeconds: undefined,
		});
		const hash = configHash(base, "/d");
		expect(configHash({ ...base, stopTimeoutSeconds: 10 }, "/d")).toBe(hash);
		expect(configHash({ ...base, stopTimeoutSeconds: 120 }, "/d")).not.toBe(
			hash
		);
		expect(configHash({ ...base, extraMounts: [] }, "/d")).toBe(hash);
	});

	test("a whole stop fits the prepare-shutdown timeout", () => {
		// Stop command wait + grace + margin + the two kill waits (15 s each).
		for (const grace of [1, 10, 120, 150]) {
			const total =
				stopCommandWaitMs(STOP_COMMAND_TIMEOUT_MS, grace) +
				grace * 1000 +
				TERMINATE_MARGIN_MS;
			expect(total).toBeLessThanOrEqual(STOP_BUDGET_MS + TERMINATE_MARGIN_MS);
			expect(total + 15_000).toBeLessThanOrEqual(PREPARE_SHUTDOWN_TIMEOUT_MS);
		}
		expect(stopCommandWaitMs(STOP_COMMAND_TIMEOUT_MS, 10)).toBe(30_000);
		expect(stopCommandWaitMs(STOP_COMMAND_TIMEOUT_MS, 150)).toBe(10_000);
	});
});

describe("extra mounts in the run arguments", () => {
	test("Garry's Mod mounts garrysmod/data from the data directory", () => {
		const config = configOf(GAMES.gmod);
		const args = buildRunArgs(config, {
			dataDir: "/mnt/gamevol/data",
			hash: "h",
		});
		expect(valuesOf(args, "--volume")).toEqual([
			"/mnt/gamevol/data:/home/gmod/server",
			"/mnt/gamevol/data/garrysmod/data:/home/gmod/server/garrysmod/data",
		]);
		// The image is still the last argument.
		expect(args.at(-1)).toBe(config.image);
	});

	test("a game without extra mounts has only the data mount", () => {
		for (const game of GAME_LIST.filter((g) => !g.extraMounts)) {
			const args = buildRunArgs(configOf(game), { dataDir: "/d", hash: "h" });
			expect(valuesOf(args, "--volume")).toEqual([`/d:${game.dataMountPath}`]);
		}
	});

	test("the mounts are part of the config hash", () => {
		const config = configOf(GAMES.gmod);
		const hash = configHash(config, "/d");
		expect(configHash(config, "/d")).toBe(hash);
		expect(configHash({ ...config, extraMounts: undefined }, "/d")).not.toBe(
			hash
		);
		expect(
			configHash(
				{
					...config,
					extraMounts: [
						{ source: "garrysmod/data", target: "/home/gmod/server/other" },
					],
				},
				"/d"
			)
		).not.toBe(hash);
		expect(
			configHash(
				{
					...config,
					extraMounts: [
						{
							source: "garrysmod/cache",
							target: "/home/gmod/server/garrysmod/data",
						},
					],
				},
				"/d"
			)
		).not.toBe(hash);
	});

	test("the schema refuses a bad source or target", () => {
		const parse = (source: string, target: string) =>
			GameRuntimeConfigSchema.safeParse({
				...configOf(GAMES.gmod),
				extraMounts: [{ source, target }],
			}).success;
		expect(parse("garrysmod/data", "/home/gmod/server/garrysmod/data")).toBe(
			true
		);
		expect(parse("../etc", "/x")).toBe(false);
		expect(parse("/etc", "/x")).toBe(false);
		expect(parse("a", "x")).toBe(false);
	});

	const badSources = [
		"",
		"/etc",
		"../etc",
		"a/../../etc",
		"a//b",
		"a/./b",
		"a/",
		"a:b",
		"a b",
		"a\\b",
		"..",
		".",
	];
	const badTargets = ["", "/", "relative", "/a/../b", "/a//b", "/a:ro", "/a b"];

	test("the agent refuses a bad source even when the schema was skipped", () => {
		for (const source of badSources) {
			const config = rawConfig([{ source, target: "/x/data" }]);
			expect(() => checkedExtraMounts(config)).toThrow(AgentError);
			expect(() => extraMountVolumes(config, "/d")).toThrow(AgentError);
			expect(() => buildRunArgs(config, { dataDir: "/d", hash: "h" })).toThrow(
				AgentError
			);
			expect(() => configHash(config, "/d")).toThrow(AgentError);
		}
	});

	test("the agent refuses a bad target, a hidden data mount and repeats", () => {
		for (const target of badTargets) {
			expect(() =>
				checkedExtraMounts(rawConfig([{ source: "a", target }]))
			).toThrow(AgentError);
		}
		// On the data mount, or above it.
		for (const target of ["/home/gmod/server", "/home/gmod", "/home"]) {
			expect(() =>
				checkedExtraMounts(rawConfig([{ source: "a", target }]))
			).toThrow("hide the game data");
		}
		expect(() =>
			checkedExtraMounts(
				rawConfig([
					{ source: "a", target: "/x/a" },
					{ source: "a", target: "/x/b" },
				])
			)
		).toThrow("listed twice");
		expect(() =>
			checkedExtraMounts(
				rawConfig([
					{ source: "a", target: "/x/a" },
					{ source: "b", target: "/x/a" },
				])
			)
		).toThrow("listed twice");
		expect(() =>
			checkedExtraMounts(
				rawConfig(
					[1, 2, 3, 4, 5].map((n) => ({
						source: `d${n}`,
						target: `/x/d${n}`,
					}))
				)
			)
		).toThrow("more than 4");
		expect(() => checkedExtraMounts(rawConfig([null]))).toThrow(AgentError);
		expect(() => checkedExtraMounts(rawConfig([{ source: 1 }]))).toThrow(
			AgentError
		);
	});

	test("the error is invalid_params and names no path", () => {
		try {
			checkedExtraMounts(rawConfig([{ source: "../secret", target: "/x" }]));
			throw new Error("not refused");
		} catch (error) {
			expect(error).toBeInstanceOf(AgentError);
			expect((error as AgentError).code).toBe("invalid_params");
			expect((error as AgentError).message).not.toContain("secret");
		}
	});
});

describe("extra mount directories", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;
	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(() => cleanup());

	test("creates every missing segment as a real directory", async () => {
		// Ownership is the root-only test below: a non-root runner cannot
		// chown to the game's user, so this one runs without a file owner.
		const config = configOf(GAMES.gmod, { fileOwner: "" });
		await prepareExtraMounts(config, dir);
		expect((await lstat(join(dir, "garrysmod"))).isDirectory()).toBe(true);
		const data = await lstat(join(dir, "garrysmod", "data"));
		expect(data.isDirectory()).toBe(true);
		expect(data.isSymbolicLink()).toBe(false);
		// A second start finds them and changes nothing.
		await writeFile(join(dir, "garrysmod", "data", "sv.db"), "x");
		await prepareExtraMounts(config, dir);
		expect((await lstat(join(dir, "garrysmod", "data", "sv.db"))).size).toBe(1);
	});

	test.if(rootTestMode())(
		"new directories get the file owner of the game (root only)",
		async () => {
			await prepareExtraMounts(configOf(GAMES.gmod), dir);
			const data = await lstat(join(dir, "garrysmod", "data"));
			expect([data.uid, data.gid]).toEqual([1000, 1000]);
		}
	);

	test("does nothing for a game without extra mounts", async () => {
		await prepareExtraMounts(configOf(GAMES.rust), dir);
		await expect(lstat(join(dir, "garrysmod"))).rejects.toThrow();
	});

	test("refuses a file where a folder must be", async () => {
		await mkdir(join(dir, "garrysmod"));
		await writeFile(join(dir, "garrysmod", "data"), "not a folder");
		await expect(prepareExtraMounts(configOf(GAMES.gmod), dir)).rejects.toThrow(
			"must be a folder"
		);
	});

	test("refuses a bad source before it touches the disk", async () => {
		await expect(
			prepareExtraMounts(
				rawConfig([{ source: "../outside", target: "/x/y" }]),
				join(dir, "data")
			)
		).rejects.toThrow(AgentError);
		await expect(lstat(join(dir, "outside"))).rejects.toThrow();
	});

	test("refuses a link in the path, also as the last segment", async () => {
		const outside = join(dir, "outside");
		const data = join(dir, "data");
		await mkdir(outside);
		await mkdir(join(data, "garrysmod"), { recursive: true });
		try {
			await symlink(outside, join(data, "garrysmod", "data"), "dir");
		} catch {
			// Creating links needs a privilege on Windows: nothing to check.
			return;
		}
		await expect(
			prepareExtraMounts(configOf(GAMES.gmod), data)
		).rejects.toThrow("link");

		const second = join(dir, "data2");
		await mkdir(second);
		await symlink(outside, join(second, "garrysmod"), "dir");
		await expect(
			prepareExtraMounts(configOf(GAMES.gmod), second)
		).rejects.toThrow("link");
		// Nothing was created behind the link.
		await expect(lstat(join(outside, "data"))).rejects.toThrow();
	});
});

// ---------------------------------------------------------------------------
// Stop path
// ---------------------------------------------------------------------------

interface StopCalls {
	killed: number;
	terminated: (number | undefined)[];
	written: string[];
}

/** A runtime whose game exits on the stop command, on SIGTERM, or only on kill. */
class StopDriver implements RuntimeDriver {
	readonly kind = "process" as const;
	readonly calls: StopCalls = { killed: 0, terminated: [], written: [] };
	killedAt = 0;
	terminatedAt = 0;
	private readonly exitsOn: "command" | "terminate" | "kill";

	constructor(exitsOn: "command" | "terminate" | "kill") {
		this.exitsOn = exitsOn;
	}

	attach(): Promise<GameHandle | null> {
		return Promise.resolve(null);
	}

	exec(): Promise<RuntimeExecResult> {
		return Promise.reject(new Error("unsupported"));
	}

	install(): Promise<void> {
		return Promise.resolve();
	}

	launch(config: GameRuntimeConfig, onLine: LineSink): Promise<GameHandle> {
		let resolveExit: (code: number | null) => void = () => undefined;
		const exited = new Promise<number | null>((resolve) => {
			resolveExit = resolve;
		});
		setTimeout(() => onLine("started"), 1);
		return Promise.resolve({
			exited,
			kill: () => {
				this.calls.killed += 1;
				this.killedAt = performance.now();
				resolveExit(137);
				return Promise.resolve();
			},
			pid: null,
			terminate: (graceSeconds?: number) => {
				this.calls.terminated.push(graceSeconds);
				this.terminatedAt = performance.now();
				if (this.exitsOn === "terminate") {
					resolveExit(0);
				}
				return Promise.resolve();
			},
			write: (line: string) => {
				this.calls.written.push(line);
				if (this.exitsOn === "command" && line === config.stopCommand) {
					resolveExit(0);
				}
				return Promise.resolve();
			},
		});
	}

	remove(): Promise<void> {
		return Promise.resolve();
	}

	usage(): Promise<RuntimeUsage> {
		return Promise.resolve(ZERO_USAGE);
	}
}

describe("stop path", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;
	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(() => cleanup());

	async function running(
		driver: StopDriver,
		config: GameRuntimeConfig,
		timings: { stopCommandTimeoutMs?: number; terminateMarginMs?: number } = {}
	) {
		const events: AgentEvent[] = [];
		const game = new GameManager({
			dataDir: join(dir, "data"),
			driver,
			emit: (event) => events.push(event),
			stateDir: join(dir, "state"),
			timings: { stopCommandTimeoutMs: 50, terminateMarginMs: 50, ...timings },
		});
		await game.onWelcome({ ...config, startedPattern: "started" });
		await waitFor(() => game.state === "running");
		const lines = () =>
			events.flatMap((event) => (event.event === "console" ? event.lines : []));
		return { game, lines };
	}

	test("a game without a stop command gets SIGTERM at once with its grace", async () => {
		const driver = new StopDriver("terminate");
		const { game, lines } = await running(driver, configOf(GAMES.rust));
		const before = performance.now();
		await game.stop();
		expect(game.state).toBe("stopped");
		expect(driver.calls.written).toEqual([]);
		expect(driver.calls.terminated).toEqual([120]);
		expect(driver.calls.killed).toBe(0);
		// No wait for a stop command that was never sent.
		expect(driver.terminatedAt - before).toBeLessThan(1000);
		game.console.flush();
		expect(lines().join("\n")).toContain(
			"Asking the server to save and stop (up to 120 seconds)."
		);
	});

	test("every game without console input stops by SIGTERM only", async () => {
		for (const definition of GAME_LIST.filter((g) => !g.consoleInput)) {
			expect(definition.stopCommand).toBe("");
			const driver = new StopDriver("terminate");
			const { game } = await running(driver, configOf(definition));
			await game.stop();
			expect(driver.calls.written).toEqual([]);
			expect(driver.calls.terminated).toEqual([
				gameStopTimeoutSeconds(definition),
			]);
		}
	});

	test("a game with a stop command is asked first and not signalled", async () => {
		const driver = new StopDriver("command");
		const { game } = await running(driver, configOf(GAMES.terraria));
		await game.stop();
		expect(driver.calls.written).toEqual(["exit"]);
		expect(driver.calls.terminated).toEqual([]);
		expect(driver.calls.killed).toBe(0);
	});

	test("the stop command is followed by SIGTERM with the default grace", async () => {
		const driver = new StopDriver("terminate");
		const { game } = await running(
			driver,
			configOf(GAMES.tf2, { stopTimeoutSeconds: undefined })
		);
		await game.stop();
		expect(driver.calls.written).toEqual(["quit"]);
		expect(driver.calls.terminated).toEqual([10]);
		expect(driver.calls.killed).toBe(0);
	});

	test("the kill comes only after the grace has passed", async () => {
		const driver = new StopDriver("kill");
		const { game } = await running(
			driver,
			configOf(GAMES.rust, { stopTimeoutSeconds: 1 })
		);
		await game.stop();
		expect(driver.calls.terminated).toEqual([1]);
		expect(driver.calls.killed).toBe(1);
		// One second of grace (plus the 50 ms test margin), not less.
		expect(driver.killedAt - driver.terminatedAt).toBeGreaterThanOrEqual(1000);
		expect(driver.killedAt - driver.terminatedAt).toBeLessThan(4000);
		expect(game.state).toBe("stopped");
	});

	test("host.prepareShutdown uses the same stop path", async () => {
		const driver = new StopDriver("terminate");
		const { game } = await running(driver, configOf(GAMES.valheim));
		expect(await game.prepareHostShutdown()).toBe(true);
		expect(driver.calls.written).toEqual([]);
		expect(driver.calls.terminated).toEqual([120]);
		expect(game.state).toBe("stopped");
	});

	test("console commands are refused for a game without console input", async () => {
		const driver = new StopDriver("terminate");
		const { game } = await running(driver, configOf(GAMES.valheim));
		await expect(game.sendCommand("save")).rejects.toMatchObject({
			code: "unsupported",
		});
		expect(driver.calls.written).toEqual([]);
		await game.stop();

		const withConsole = new StopDriver("command");
		const second = await running(withConsole, configOf(GAMES.terraria));
		await second.game.sendCommand("playing");
		expect(withConsole.calls.written).toEqual(["playing"]);
		await second.game.stop();
	});
});

// ---------------------------------------------------------------------------
// Players and query
// ---------------------------------------------------------------------------
