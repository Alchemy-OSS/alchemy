/**
 * More games: player lists by game family (the A2S list of Rust, Valheim
 * and Project Zomboid against a local Steam query server), the A2S query
 * target of the generic games and the simulated game's console dialect.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { GAME_LIST, GAMES, isCoreGameId } from "@alchemy/shared/games";
import type { PowerState } from "@alchemy/shared/protocol";
import { ADVERTISED_FEATURES } from "../src/agent";
import { ConsoleBuffer } from "../src/console";
import {
	bannedUserCfgFor,
	detectFlavor,
	FakeRoster,
} from "../src/dev/fake-players";
import { PlayerTracker } from "../src/players";
import type { RuntimeExecResult } from "../src/runtime/types";
import { queryTarget } from "../src/stats";
import { fakeA2sServer, infoReply, playersReply } from "./a2s-packets";
import { configOf } from "./game-config";
import { tempDir } from "./helpers";

const STATUS_FLAVOR = "tf2" as const;

/** S2A_INFO fields shared by the A2S cases (counts set per test). */
const INFO = {
	appId: 252_490,
	bots: 0,
	folder: "rust",
	game: "Rust",
	gamePort: 28_015,
	keywords: "mp100,cp0,pt0,qp0,v2575",
	map: "Procedural Map",
	name: "Alchemy test server",
	steamId: 90_000_000_000_000_001n,
	version: "2575",
};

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

	/** How each generic game answers the player list. */
	const GENERIC_QUERY = {
		palworld: "none",
		"project-zomboid": "a2s",
		rust: "a2s",
		satisfactory: "none",
		terraria: "none",
		valheim: "a2s",
	} as const;
	type GenericId = keyof typeof GENERIC_QUERY;
	const A2S_GAMES = (Object.keys(GENERIC_QUERY) as GenericId[]).filter(
		(id) => GENERIC_QUERY[id] === "a2s"
	);

	function a2sTracker(gameId: GenericId, queryPort: number) {
		const roster = new FakeRoster({ dir, flavor: "generic", maxPlayers: 8 });
		const { game, sent } = fakeGame(roster);
		const tracker = new PlayerTracker({
			config: () => configOf(GAMES[gameId], { queryPort }),
			emit: () => undefined,
			game,
			runtime: processRuntime,
		});
		return { sent, tracker };
	}

	test("the agent tells the control plane it lists generic games over A2S", () => {
		expect(ADVERTISED_FEATURES).toContain("players-a2s");
	});

	test("the generic games and how each one lists players", () => {
		const generic: string[] = GAME_LIST.filter(
			(g) => g.family === "generic" && isCoreGameId(g.id)
		).map((g) => g.id);
		expect(generic.sort()).toEqual(Object.keys(GENERIC_QUERY).sort());
		for (const [id, query] of Object.entries(GENERIC_QUERY)) {
			expect(configOf(GAMES[id as GenericId]).query).toBe(query);
		}
	});

	for (const gameId of A2S_GAMES) {
		test(`${gameId} lists names, score and time from A2S and sends no command`, async () => {
			const server = await fakeA2sServer({
				info: infoReply({ ...INFO, max: 32, players: 2 }),
				players: playersReply([
					{ duration: 754.6, name: "Jürgen", score: 12 },
					{ duration: 30, name: "Night Owl", score: 0 },
				]),
			});
			try {
				const { sent, tracker } = a2sTracker(gameId, server.port);
				const snapshot = await tracker.list();
				expect(snapshot).toMatchObject({
					max: 32,
					online: 2,
					source: "a2s",
					supported: true,
				});
				expect(
					snapshot.players.map((p) => [p.name, p.score, p.durationSeconds])
				).toEqual([
					["Jürgen", 12, 755],
					["Night Owl", 0, 30],
				]);
				expect(sent).toEqual([]);
				// Both queries went through the challenge handshake.
				expect(server.requests.filter((t) => t === 0x54)).toHaveLength(2);
				expect(server.requests.filter((t) => t === 0x55)).toHaveLength(2);
			} finally {
				server.close();
			}
		});
	}

	test("rust: a full server's list arrives in one datagram", async () => {
		const many = Array.from({ length: 60 }, (_, i) => ({
			duration: 60 * i,
			name: `survivor${i}`,
			score: i,
		}));
		const server = await fakeA2sServer({
			info: infoReply({ ...INFO, max: 100, players: 60 }),
			players: playersReply(many),
		});
		try {
			const snapshot = await a2sTracker("rust", server.port).tracker.list();
			expect(snapshot).toMatchObject({ max: 100, online: 60, supported: true });
			expect(snapshot.players).toHaveLength(60);
			expect(snapshot.players[59]).toMatchObject({
				durationSeconds: 3540,
				name: "survivor59",
				score: 59,
			});
		} finally {
			server.close();
		}
	});

	test("valheim: blank names give the count and no rows", async () => {
		const server = await fakeA2sServer({
			info: infoReply({ ...INFO, max: 10, players: 3 }),
			players: playersReply([
				{ duration: 5, name: "", score: 0 },
				{ duration: 6, name: "", score: 0 },
				{ duration: 7, name: "", score: 0 },
			]),
		});
		try {
			expect(
				await a2sTracker("valheim", server.port).tracker.list()
			).toMatchObject({
				max: 10,
				online: 3,
				players: [],
				source: "a2s",
				supported: true,
			});
		} finally {
			server.close();
		}
	});

	test("an A2S game that does not answer reports the unsupported snapshot", async () => {
		// A socket that never replies: both queries time out (2 s).
		const silent = await Bun.udpSocket({
			hostname: "127.0.0.1",
			socket: { data: () => undefined },
		});
		try {
			const started = Date.now();
			const { sent, tracker } = a2sTracker("project-zomboid", silent.port);
			expect(await tracker.list()).toMatchObject({
				players: [],
				source: "none",
				supported: false,
			});
			expect(Date.now() - started).toBeLessThan(4000);
			expect(sent).toEqual([]);
		} finally {
			silent.close();
		}
	}, 10_000);

	test("generic games without an A2S query report the unsupported snapshot and send nothing", async () => {
		for (const [id, query] of Object.entries(GENERIC_QUERY)) {
			if (query === "a2s") {
				continue;
			}
			const roster = new FakeRoster({ dir, flavor: "generic", maxPlayers: 8 });
			roster.handle("join Someone");
			const { game, sent } = fakeGame(roster);
			const tracker = new PlayerTracker({
				config: () => configOf(GAMES[id as GenericId]),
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
