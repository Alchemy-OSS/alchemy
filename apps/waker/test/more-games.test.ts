/**
 * More games: the Source handler reads the folder, description and app id
 * of the A2S_INFO reply from the game definition, and games without a wake
 * protocol (the `generic` family) get no socket and no reply.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { GAME_LIST, GAMES, type GameId } from "@alchemy/shared/games";
import type { WakerAssignment } from "@alchemy/shared/waker";
import { wakerListenPorts } from "@alchemy/shared/waker";

import { FakeControl } from "../src/dev";
import {
	buildConnect,
	buildGetChallenge,
	buildInfoRequest,
	buildSnsChallengeRequest,
	ChallengeStore,
	handleSourceDatagram,
	infoReply,
	parseChallengeReply,
	parseConnectChallengeReply,
	parseInfoReply,
	sourceGameMeta,
} from "../src/protocols/source";
import { Waker } from "../src/waker";

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");
const ascii = (text: string): string =>
	Buffer.from(text, "utf8").toString("hex");

const infoFor = (gameId: GameId) => ({
	gameId,
	gamePort: 27_015,
	maxPlayers: 24,
	name: "My Server",
});

/** The exact A2S_INFO bytes for a sleeping server, written out by hand. */
const expectedInfo = (
	folder: string,
	game: string,
	appIdLittleEndian: string
): string =>
	[
		"ffffffff",
		"49", // S2A_INFO
		"11", // protocol 17
		`${ascii("[Sleeping] My Server")}00`,
		`${ascii("sleeping")}00`,
		`${ascii(folder)}00`,
		`${ascii(game)}00`,
		appIdLittleEndian,
		"00", // players
		"18", // max players 24
		"00", // bots
		"64", // dedicated
		"6c", // linux
		"00", // public
		"00", // no VAC
		`${ascii("1.0.0.0")}00`,
		"80", // EDF: port
		"8769", // 27015
	].join("");

describe("source game meta", () => {
	test("TF2 and CS2 replies are byte for byte what they were", () => {
		expect(sourceGameMeta("tf2")).toEqual({
			appId: 440,
			folder: "tf",
			game: "Team Fortress",
		});
		expect(sourceGameMeta("cs2")).toEqual({
			appId: 730,
			folder: "csgo",
			game: "Counter-Strike 2",
		});
		expect(hex(infoReply(infoFor("tf2")))).toBe(
			expectedInfo("tf", "Team Fortress", "b801")
		);
		expect(hex(infoReply(infoFor("cs2")))).toBe(
			expectedInfo("csgo", "Counter-Strike 2", "da02")
		);
	});

	test("Garry's Mod answers with folder garrysmod and app 4000", () => {
		expect(sourceGameMeta("gmod")).toEqual({
			appId: 4000,
			folder: "garrysmod",
			game: "Garry's Mod",
		});
		expect(hex(infoReply(infoFor("gmod")))).toBe(
			expectedInfo("garrysmod", "Garry's Mod", "a00f")
		);
	});

	test("Left 4 Dead 2 answers with folder left4dead2 and app 550", () => {
		expect(sourceGameMeta("l4d2")).toEqual({
			appId: 550,
			folder: "left4dead2",
			game: "Left 4 Dead 2",
		});
		expect(hex(infoReply(infoFor("l4d2")))).toBe(
			expectedInfo("left4dead2", "Left 4 Dead 2", "2602")
		);
	});

	test("every source game has meta and every other game has none", () => {
		for (const game of GAME_LIST) {
			const meta = sourceGameMeta(game.id);
			if (game.family === "source") {
				expect(meta).not.toBeNull();
				expect(meta?.appId).toBeLessThanOrEqual(65_535);
			} else {
				expect(meta).toBeNull();
			}
		}
	});
});

describe("source handler for the new games", () => {
	const now = 1_000_000;

	for (const gameId of ["gmod", "l4d2"] as const) {
		test(`${gameId}: info after a challenge, connect wakes like TF2`, () => {
			const challenges = new ChallengeStore();
			const context = {
				challenges,
				info: infoFor(gameId),
				now,
				source: "198.51.100.7",
			};
			const first = handleSourceDatagram(buildInfoRequest(), context);
			expect(first.kind).toBe("challenge");
			expect(first.wake).toBe(false);
			const challenge = parseChallengeReply(first.reply as Uint8Array);
			const second = handleSourceDatagram(
				buildInfoRequest(challenge as number),
				context
			);
			expect(second.kind).toBe("info");
			expect(second.wake).toBe(false);
			const parsed = parseInfoReply(second.reply as Uint8Array);
			expect(parsed?.appId).toBe(GAMES[gameId].steamAppId as number);
			expect(parsed?.folder).toBe(GAMES[gameId].sourceInfo?.folder as string);
			expect(parsed?.players).toBe(0);
			expect(parsed?.port).toBe(27_015);

			const hello = handleSourceDatagram(buildGetChallenge(1234), context);
			const ids = parseConnectChallengeReply(hello.reply as Uint8Array);
			const join = handleSourceDatagram(
				buildConnect(ids?.serverChallenge as number, 1234),
				context
			);
			expect(join.kind).toBe("connect");
			expect(join.wake).toBe(true);
			// A connect without the echoed challenge never wakes.
			const spoofed = handleSourceDatagram(buildConnect(1, 1234), {
				...context,
				source: "203.0.113.50",
			});
			expect(spoofed).toEqual({ kind: "ignored", wake: false });
			// The Steam Networking Sockets join is CS2 only.
			expect(handleSourceDatagram(buildSnsChallengeRequest(), context)).toEqual(
				{ kind: "ignored", wake: false }
			);
		});
	}

	test("a generic game gets no answer and no wake from any packet", () => {
		for (const game of GAME_LIST.filter((g) => g.family === "generic")) {
			const context = {
				challenges: new ChallengeStore(),
				info: infoFor(game.id),
				now,
				source: "198.51.100.7",
			};
			for (const packet of [
				buildInfoRequest(),
				buildGetChallenge(1),
				buildConnect(1, 1),
				buildSnsChallengeRequest(),
			]) {
				expect(handleSourceDatagram(packet, context)).toEqual({
					kind: "ignored",
					wake: false,
				});
			}
			expect(() => infoReply(infoFor(game.id))).toThrow();
		}
	});
});

describe("listen ports", () => {
	test("the new games add no port to the waker", () => {
		expect(
			wakerListenPorts()
				.map((p) => `${p.port}/${p.protocol}`)
				.sort()
		).toEqual(
			["19132/udp", "25565/tcp", "27015/tcp", "27015/udp", "27020/udp"].sort()
		);
	});
});

describe("waker with assignments of the new games", () => {
	const GMOD_IP = "127.0.0.21";
	const RUST_IP = "127.0.0.22";
	const assignments: WakerAssignment[] = [
		{
			gameId: "gmod",
			ip: GMOD_IP,
			maxPlayers: 16,
			name: "Sandbox",
			ports: [{ port: 27_015, protocol: "udp" }],
			serverId: "gmod",
			state: "hibernated",
		},
		{
			// The control plane never assigns a generic game; if one arrives
			// anyway the waker stays silent, also on a port it listens on.
			gameId: "rust",
			ip: RUST_IP,
			maxPlayers: 50,
			name: "Rust",
			ports: [
				{ port: 28_015, protocol: "udp" },
				{ port: 27_015, protocol: "udp" },
			],
			serverId: "rust",
			state: "hibernated",
		},
	];
	const control = new FakeControl(assignments, 5);
	const waker = new Waker({
		addresses: null,
		bindPort: () => 0,
		control,
		listenPorts: [
			{ port: 27_015, protocol: "udp" },
			{ port: 28_015, protocol: "udp" },
		],
		pollIntervalSeconds: 3600,
		tcpHostname: "127.0.0.1",
	});

	beforeAll(async () => {
		await waker.start();
	});
	afterAll(async () => {
		await waker.stop();
	});

	test("binds for Garry's Mod and for nothing of a generic game", () => {
		expect(waker.udpPort(GMOD_IP, 27_015)).toBeNumber();
		expect(waker.udpPort(RUST_IP, 28_015)).toBeUndefined();
		expect(waker.udpPort(RUST_IP, 27_015)).toBeUndefined();
		expect(waker.registry.size).toBe(2);
	});

	test("a wake is never requested for the generic game", () => {
		expect(control.wakes).toEqual([]);
	});
});
