import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { join } from "node:path";
import { GAMES } from "@alchemy/shared/games";
import type {
	AgentEvent,
	GameRuntimeConfig,
	PowerState,
} from "@alchemy/shared/protocol";
import { GameManager } from "../src/game";
import type { A2sInfo } from "../src/query/a2s";
import type { GameHandle, RuntimeDriver } from "../src/runtime/types";
import { ZERO_USAGE } from "../src/runtime/types";
import {
	STARTED_BY_QUERY_REASON,
	StartedByQuery,
} from "../src/started-by-query";
import { configOf } from "./game-config";
import { tempDir, waitFor } from "./helpers";

const INFO: A2sInfo = { bots: 0, max: 16, name: "Alchemy GMod", players: 0 };

/** The GameManager surface the watch reads, with a counted query. */
function fakeGame(config: GameRuntimeConfig, answerAfter: number) {
	const calls: { host: string; port: number }[] = [];
	const game = {
		config: config as GameRuntimeConfig | null,
		markRunning(reason?: string) {
			this.reasons.push(reason);
			this.state = "running" as PowerState;
		},
		reasons: [] as (string | undefined)[],
		state: "starting" as PowerState,
	};
	const query = (host: string, port: number) => {
		calls.push({ host, port });
		return Promise.resolve(calls.length >= answerAfter ? INFO : null);
	};
	return { calls, game, query };
}

/** Run the timers due in `ms`, then let the awaited query answers settle. */
async function advance(ms: number): Promise<void> {
	jest.advanceTimersByTime(ms);
	for (let turn = 0; turn < 5; turn += 1) {
		await Promise.resolve();
	}
}

describe("started by the A2S query", () => {
	beforeEach(() => {
		jest.useFakeTimers();
	});
	afterEach(() => {
		jest.useRealTimers();
	});

	test("a starting A2S game is running once it answers", async () => {
		const { calls, game, query } = fakeGame(configOf(GAMES.gmod), 3);
		new StartedByQuery(game, { intervalMs: 5, query }).watch();
		for (let tick = 0; tick < 3; tick += 1) {
			expect(game.state).toBe("starting");
			await advance(5);
		}
		expect(game.state).toBe("running");
		expect(game.reasons).toEqual([STARTED_BY_QUERY_REASON]);
		expect(calls).toHaveLength(3);
		expect(calls[0]).toEqual({ host: "127.0.0.1", port: 27_015 });
	});

	test("asks the query port, not the game port", async () => {
		const { calls, game, query } = fakeGame(configOf(GAMES.rust), 1);
		new StartedByQuery(game, { intervalMs: 5, query }).watch();
		await advance(5);
		expect(game.state).toBe("running");
		expect(calls[0]?.port).toBe(28_017);
	});

	test("games without an A2S query are left to their started line", async () => {
		for (const config of [
			configOf(GAMES.terraria),
			configOf(GAMES.gmod, { query: "none" }),
			configOf(GAMES.gmod, { query: "minecraft" }),
		]) {
			const { calls, game, query } = fakeGame(config, 1);
			new StartedByQuery(game, { intervalMs: 5, query }).watch();
			await advance(50);
			expect(calls).toEqual([]);
			expect(game.state).toBe("starting");
		}
	});

	test("stops asking when the run leaves starting another way", async () => {
		const { calls, game, query } = fakeGame(configOf(GAMES.l4d2), 1000);
		new StartedByQuery(game, { intervalMs: 5, query }).watch();
		await advance(5);
		await advance(5);
		expect(calls).toHaveLength(2);
		game.state = "running";
		await advance(50);
		expect(calls).toHaveLength(2);
		expect(game.reasons).toEqual([]);
	});

	test("a new run ends the watch of the run before", async () => {
		const { calls, game, query } = fakeGame(configOf(GAMES.gmod), 1);
		const watch = new StartedByQuery(game, { intervalMs: 100, query });
		watch.watch();
		await advance(50);
		watch.watch();
		// The first loop's tick, 100 ms after the first watch, must not ask.
		await advance(50);
		expect(calls).toEqual([]);
		// The one question comes from the second loop, 100 ms after its watch.
		await advance(50);
		expect(calls).toHaveLength(1);
		expect(game.state).toBe("running");
		expect(game.reasons).toEqual([STARTED_BY_QUERY_REASON]);
	});
});

/** A game that runs but never prints its started line (srcds without a TTY). */
class SilentDriver implements RuntimeDriver {
	readonly kind = "process" as const;
	attach = () => Promise.resolve(null);
	exec = () => Promise.reject(new Error("unsupported"));
	install = () => Promise.resolve();
	remove = () => Promise.resolve();
	usage = () => Promise.resolve(ZERO_USAGE);
	launch(): Promise<GameHandle> {
		let exit: (code: number | null) => void = () => undefined;
		const exited = new Promise<number | null>((resolve) => {
			exit = resolve;
		});
		const end = () => {
			exit(0);
			return Promise.resolve();
		};
		return Promise.resolve({
			exited,
			kill: end,
			pid: null,
			terminate: end,
			write: () => Promise.resolve(),
		});
	}
}

/** A UDP server on `hostname` that answers A2S_INFO without a challenge, as srcds does. */
async function a2sServer(hostname: string) {
	// A2S_INFO answer without a challenge, as srcds sends it.
	const enc = new TextEncoder();
	const answer = Uint8Array.from([
		0xff,
		0xff,
		0xff,
		0xff,
		0x49,
		17,
		...enc.encode("Alchemy GMod\0gm_construct\0garrysmod\0Garry's Mod\0"),
		0xa0,
		0x0f,
		0,
		16,
		0,
		0x64,
		0x6c,
		0x00,
		0x01,
	]);
	return await Bun.udpSocket({
		hostname,
		socket: {
			data(sock, _data, port, address) {
				sock.send(answer, port, address);
			},
		},
	});
}

describe("GameManager: started by the query", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;
	let server: { close: () => void } | null = null;
	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(async () => {
		server?.close();
		server = null;
		await cleanup();
	});

	test("a silent srcds game is running when it answers A2S, not after the fallback", async () => {
		const socket = await a2sServer("127.0.0.1");
		server = socket;
		const events: AgentEvent[] = [];
		const game = new GameManager({
			dataDir: join(dir, "data"),
			driver: new SilentDriver(),
			emit: (event) => events.push(event),
			stateDir: join(dir, "state"),
			timings: { startedFallbackMs: 60_000, stopCommandTimeoutMs: 50 },
		});
		await game.onWelcome(
			configOf(GAMES.gmod, { queryPort: socket.port, startedPattern: "never" })
		);
		expect(game.state).toBe("starting");
		await waitFor(() => game.state === "running", { timeoutMs: 15_000 });
		const reasons = events.flatMap((event) =>
			event.event === "state" && event.state === "running" ? [event.reason] : []
		);
		expect(reasons).toEqual([STARTED_BY_QUERY_REASON]);
		await game.stop();
	});

	test("asks AGENT_QUERY_HOST, not loopback, when it is set (#72)", async () => {
		// srcds with `+ip 0.0.0.0` answers on the VM's private address only.
		const socket = await a2sServer("127.0.0.2");
		server = socket;
		const events: AgentEvent[] = [];
		const game = new GameManager({
			dataDir: join(dir, "data"),
			driver: new SilentDriver(),
			emit: (event) => events.push(event),
			queryHost: "127.0.0.2",
			stateDir: join(dir, "state"),
			timings: { startedFallbackMs: 60_000, stopCommandTimeoutMs: 50 },
		});
		await game.onWelcome(
			configOf(GAMES.tf2, { queryPort: socket.port, startedPattern: "never" })
		);
		await waitFor(() => game.state === "running", { timeoutMs: 15_000 });
		const reasons = events.flatMap((event) =>
			event.event === "state" && event.state === "running" ? [event.reason] : []
		);
		expect(reasons).toEqual([STARTED_BY_QUERY_REASON]);
		await game.stop();
	});
});
