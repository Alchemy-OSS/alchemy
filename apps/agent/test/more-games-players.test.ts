/**
 * More games: player lists by game family, the A2S query target of the
 * generic games and the simulated game's console dialect.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { GAME_LIST, GAMES } from "@alchemy/shared/games";
import type { PowerState } from "@alchemy/shared/protocol";
import { ConsoleBuffer } from "../src/console";
import {
	bannedUserCfgFor,
	detectFlavor,
	FakeRoster,
} from "../src/dev/fake-players";
import { PlayerTracker } from "../src/players";
import type { RuntimeExecResult } from "../src/runtime/types";
import { queryTarget } from "../src/stats";
import { configOf } from "./game-config";
import { tempDir } from "./helpers";

const STATUS_FLAVOR = "tf2" as const;

function fakeGame(roster: FakeRoster) {
	const consoleBuffer = new ConsoleBuffer(() => undefined);
	const sent: string[] = [];
	const game = {
		console: consoleBuffer,
		sendCommand: (command: string) => {
			sent.push(command);
			queueMicrotask(() => {
				for (const line of roster.handle(command) ?? []) {
					consoleBuffer.push(line.text);
				}
			});
			return Promise.resolve();
		},
		state: "running" as PowerState,
	};
	return { game, sent };
}

const processRuntime = {
	exec: (): Promise<RuntimeExecResult> =>
		Promise.reject(new Error("unsupported")),
	kind: "process" as const,
};

describe("players by game family", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;
	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(() => cleanup());

	for (const gameId of ["gmod", "l4d2"] as const) {
		test(`${gameId} lists players from console status like TF2`, async () => {
			const roster = new FakeRoster({
				dir,
				flavor: STATUS_FLAVOR,
				maxPlayers: 16,
			});
			roster.load();
			roster.handle("join Medic");
			roster.handle('join "Scout Two"');
			const { game, sent } = fakeGame(roster);
			const tracker = new PlayerTracker({
				// No A2S in the test: the console `status` reply alone.
				config: () => configOf(GAMES[gameId], { query: "none" }),
				emit: () => undefined,
				game,
				runtime: processRuntime,
			});
			const snapshot = await tracker.list();
			expect(sent).toEqual(["status"]);
			expect(snapshot).toMatchObject({
				max: 16,
				online: 2,
				source: "console",
				supported: true,
			});
			expect(snapshot.players.map((p) => [p.name, p.userId])).toEqual([
				["Medic", 2],
				["Scout Two", 3],
			]);
			// The query stays hidden from the panel console.
			expect(game.console.history(50)).toEqual([]);
		});
	}

	test("every generic game reports the unsupported snapshot and sends nothing", async () => {
		for (const definition of GAME_LIST.filter((g) => g.family === "generic")) {
			const roster = new FakeRoster({
				dir,
				flavor: "generic",
				maxPlayers: 8,
			});
			roster.handle("join Someone");
			const { game, sent } = fakeGame(roster);
			const tracker = new PlayerTracker({
				config: () => configOf(definition),
				emit: () => undefined,
				game,
				runtime: processRuntime,
			});
			expect(await tracker.list()).toMatchObject({
				online: 0,
				players: [],
				source: "none",
				supported: false,
			});
			expect(sent).toEqual([]);
		}
	});
});

describe("A2S query target", () => {
	test("Rust, Valheim and Project Zomboid are asked on their query port", () => {
		expect(queryTarget(configOf(GAMES.rust))).toBe(28_017);
		expect(queryTarget(configOf(GAMES.valheim))).toBe(2457);
		expect(queryTarget(configOf(GAMES["project-zomboid"]))).toBe(16_261);
	});

	test("without queryPort the first UDP port would be wrong for Rust and Valheim", () => {
		// Why the control plane must send `queryPort` for every driver.
		expect(queryTarget(configOf(GAMES.rust, { queryPort: undefined }))).toBe(
			28_015
		);
		expect(queryTarget(configOf(GAMES.valheim, { queryPort: undefined }))).toBe(
			2456
		);
	});

	test("the Source games are asked on the game port", () => {
		expect(queryTarget(configOf(GAMES.gmod))).toBe(27_015);
		expect(queryTarget(configOf(GAMES.l4d2))).toBe(27_015);
	});

	test("games without a query have no target", () => {
		for (const id of ["palworld", "satisfactory", "terraria"] as const) {
			expect(queryTarget(configOf(GAMES[id]))).toBeNull();
		}
	});
});

// ---------------------------------------------------------------------------
// The simulated game
// ---------------------------------------------------------------------------

describe("simulated game flavor", () => {
	test("the family of FAKE_GAME_ID picks the console dialect", () => {
		const expected = {
			generic: "generic",
			"minecraft-bedrock": "bedrock",
			"minecraft-java": "java",
		} as const;
		for (const game of GAME_LIST) {
			const flavor = detectFlavor({ FAKE_GAME_ID: game.id });
			if (game.family === "source") {
				expect(["tf2", "cs2"]).toContain(flavor);
			} else {
				expect(flavor).toBe(expected[game.family]);
			}
		}
		expect(detectFlavor({ FAKE_GAME_ID: "gmod" })).toBe("tf2");
		expect(detectFlavor({ FAKE_GAME_ID: "l4d2" })).toBe("tf2");
		expect(detectFlavor({ CS2_SERVERNAME: "x", FAKE_GAME_ID: "cs2" })).toBe(
			"cs2"
		);
		// A Bedrock-looking variable no longer turns Valheim into Bedrock.
		expect(detectFlavor({ FAKE_GAME_ID: "valheim", SERVER_NAME: "x" })).toBe(
			"generic"
		);
	});

	test("an explicit flavor wins and an unknown id falls back to the variables", () => {
		expect(
			detectFlavor({ FAKE_GAME_FLAVOR: "generic", FAKE_GAME_ID: "tf2" })
		).toBe("generic");
		expect(detectFlavor({ FAKE_GAME_ID: "nope", SRCDS_HOSTNAME: "x" })).toBe(
			"tf2"
		);
		expect(detectFlavor({ MOTD: "x", TYPE: "PAPER" })).toBe("java");
	});

	test("the ban list path comes from the shared player list table", () => {
		expect(bannedUserCfgFor("tf2")).toBe("tf/cfg/banned_user.cfg");
		expect(bannedUserCfgFor("cs2")).toBe("game/csgo/cfg/banned_user.cfg");
		expect(bannedUserCfgFor("gmod")).toBe("garrysmod/cfg/banned_user.cfg");
		// No list file inside the data mount: the default path.
		expect(bannedUserCfgFor("l4d2")).toBe("tf/cfg/banned_user.cfg");
		expect(bannedUserCfgFor(undefined)).toBe("tf/cfg/banned_user.cfg");
	});

	test("the generic console has no player commands but keeps join and leave", async () => {
		const { cleanup, dir } = await tempDir();
		try {
			const roster = new FakeRoster({ dir, flavor: "generic", maxPlayers: 4 });
			roster.load();
			expect(roster.handle("status")).toBeNull();
			expect(roster.handle("list")).toBeNull();
			expect(roster.handle("kick Someone")).toBeNull();
			expect(roster.handle("join Someone")).not.toBeNull();
			expect(roster.online.map((p) => p.name)).toEqual(["Someone"]);
			expect(roster.handle("leave Someone")).not.toBeNull();
			expect(roster.online).toEqual([]);
		} finally {
			await cleanup();
		}
	});
});
