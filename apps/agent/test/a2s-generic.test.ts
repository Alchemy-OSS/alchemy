/**
 * The A2S fallback of the generic games (Rust, Valheim, Project Zomboid):
 * the packets they send, parsed from real byte buffers, and the snapshot
 * built from them.
 */

import { describe, expect, test } from "bun:test";
import { PLAYERS_MAX } from "@alchemy/shared/players";
import { a2sSnapshot } from "../src/players";
import {
	type A2sPlayer,
	buildInfoRequest,
	buildPlayerRequest,
	parseA2sResponse,
} from "../src/query/a2s";
import { challengeReply, infoReply, playersReply } from "./a2s-packets";

const VALHEIM_INFO = {
	appId: 892_970,
	bots: 0,
	folder: "valheim",
	game: "Valheim",
	gameId: 892_970n,
	gamePort: 2456,
	keywords: "0.219.16",
	map: "Dedicated",
	max: 10,
	name: "Vikings Only",
	players: 3,
	steamId: 90_123_456_789_012_345n,
	version: "1.0.0.0",
};

describe("A2S packets of the generic games", () => {
	test("requests carry the challenge after the payload", () => {
		const challenge = Uint8Array.from([1, 2, 3, 4]);
		const info = buildInfoRequest(challenge);
		expect([...info.subarray(0, 5)]).toEqual([0xff, 0xff, 0xff, 0xff, 0x54]);
		expect(new TextDecoder().decode(info.subarray(5, 25))).toBe(
			"Source Engine Query\0"
		);
		expect([...info.subarray(25)]).toEqual([1, 2, 3, 4]);
		expect([...buildPlayerRequest(challenge)]).toEqual([
			0xff, 0xff, 0xff, 0xff, 0x55, 1, 2, 3, 4,
		]);
	});

	test("parses the challenge reply", () => {
		expect(
			parseA2sResponse(challengeReply(Uint8Array.from([9, 8, 7, 6])))
		).toEqual({ challenge: Uint8Array.from([9, 8, 7, 6]), type: "challenge" });
	});

	test("parses S2A_INFO with the extra data fields a Steam game server adds", () => {
		expect(parseA2sResponse(infoReply(VALHEIM_INFO))).toEqual({
			bots: 0,
			max: 10,
			name: "Vikings Only",
			players: 3,
			type: "info",
		});
		// Rust: query port reply with many tags and a large app id.
		expect(
			parseA2sResponse(
				infoReply({
					appId: 252_490,
					bots: 0,
					folder: "rust",
					game: "Rust",
					gamePort: 28_015,
					keywords: "mp50,cp7,pt0,qp0,v2575,born1765000000,gmrust,oxide",
					map: "Procedural Map",
					max: 50,
					name: "Alchemy Rust",
					players: 7,
					version: "2575",
				})
			)
		).toMatchObject({ max: 50, players: 7, type: "info" });
	});

	test("parses S2A_PLAYER with blank names, as Valheim sends them", () => {
		const reply = parseA2sResponse(
			playersReply([
				{ duration: 125.4, name: "", score: 0 },
				{ duration: 61, name: "", score: 0 },
				{ duration: 2.6, name: "", score: 0 },
			])
		);
		expect(reply).toEqual({
			players: [
				{ durationSeconds: 125, name: "", score: 0 },
				{ durationSeconds: 61, name: "", score: 0 },
				{ durationSeconds: 3, name: "", score: 0 },
			],
			type: "players",
		});
	});

	test("parses UTF-8 names, negative scores and a long single-datagram list", () => {
		const reply = parseA2sResponse(
			playersReply([
				{ duration: 3600.2, name: "Jürgen", score: -2 },
				{ duration: 90, name: "名前", score: 15 },
			])
		);
		expect(reply).toEqual({
			players: [
				{ durationSeconds: 3600, name: "Jürgen", score: -2 },
				{ durationSeconds: 90, name: "名前", score: 15 },
			],
			type: "players",
		});
		// Rust answers even a long list in one datagram (no split header).
		const many = Array.from({ length: 120 }, (_, i) => ({
			duration: i,
			name: `survivor_with_a_long_name_${i}`,
			score: i,
		}));
		const bytes = playersReply(many);
		expect(bytes.length).toBeGreaterThan(1400);
		const parsed = parseA2sResponse(bytes);
		expect(parsed?.type === "players" && parsed.players).toHaveLength(120);
	});

	test("a cut-off player entry is an error, not a player", () => {
		const bytes = playersReply([{ duration: 1, name: "Cut", score: 1 }]);
		expect(() => parseA2sResponse(bytes.subarray(0, bytes.length - 3))).toThrow(
			"Truncated A2S_PLAYER entry"
		);
		expect(parseA2sResponse(Uint8Array.from([0xff, 0xff, 0xff]))).toBeNull();
	});
});

describe("a2sSnapshot", () => {
	const info = { bots: 0, max: 10, name: "Vikings Only", players: 3 };

	test("names, score and time connected when the game sends names", () => {
		const players: A2sPlayer[] = [
			{ durationSeconds: 300, name: "Ragnar", score: 4 },
			{ durationSeconds: 20, name: "Lagertha", score: 9 },
			{ durationSeconds: 1, name: "Bjorn", score: 0 },
		];
		const snapshot = a2sSnapshot(info, players);
		expect(snapshot).toMatchObject({
			max: 10,
			online: 3,
			source: "a2s",
			supported: true,
		});
		expect(snapshot.players).toEqual([
			{
				durationSeconds: 300,
				name: "Ragnar",
				pingMs: null,
				score: 4,
				steamId: null,
				userId: null,
				uuid: null,
			},
			expect.objectContaining({ durationSeconds: 20, name: "Lagertha" }),
			expect.objectContaining({ durationSeconds: 1, name: "Bjorn" }),
		]);
	});

	test("only the count when every name is blank: no rows", () => {
		const blank: A2sPlayer[] = [
			{ durationSeconds: 10, name: "", score: 0 },
			{ durationSeconds: 11, name: " ", score: 0 },
			{ durationSeconds: 12, name: "", score: 0 },
		];
		expect(a2sSnapshot(info, blank)).toMatchObject({
			max: 10,
			online: 3,
			players: [],
			source: "a2s",
			supported: true,
		});
		// A2S_PLAYER timed out: the count from A2S_INFO alone.
		expect(a2sSnapshot(info, null)).toMatchObject({
			online: 3,
			players: [],
			supported: true,
		});
	});

	test("bots are not counted as players", () => {
		expect(a2sSnapshot({ ...info, bots: 2, players: 5 }, [])).toMatchObject({
			online: 3,
		});
	});

	test("without A2S_INFO the named players are the count", () => {
		expect(
			a2sSnapshot(null, [
				{ durationSeconds: 5, name: "Ragnar", score: 0 },
				{ durationSeconds: 5, name: "", score: 0 },
			])
		).toMatchObject({ max: 0, online: 1, supported: true });
	});

	test("no answer at all is the unsupported snapshot", () => {
		expect(a2sSnapshot(null, null)).toMatchObject({
			online: 0,
			players: [],
			source: "none",
			supported: false,
		});
	});

	test("the list stays within the snapshot bound", () => {
		const many = Array.from({ length: PLAYERS_MAX + 20 }, (_, i) => ({
			durationSeconds: i,
			name: `p${i}`,
			score: 0,
		}));
		expect(a2sSnapshot(null, many).players).toHaveLength(PLAYERS_MAX);
	});
});
