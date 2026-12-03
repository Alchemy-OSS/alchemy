import { describe, expect, test } from "bun:test";

import {
	GAME_LIST,
	GAMES,
	isCoreGameId,
	templateGames,
} from "../packages/shared/src/games";
import { gameHasProbe, gamePort, probeGame, probePort } from "./game-probes";

describe("game probes", () => {
	test("which games can be probed from outside", () => {
		const probed = GAME_LIST.filter(
			(game) => isCoreGameId(game.id) && gameHasProbe(game)
		)
			.map((game) => game.id)
			.sort();
		expect<string[]>(probed).toEqual(
			[
				"cs2",
				"gmod",
				"l4d2",
				"minecraft-bedrock",
				"minecraft-java",
				"project-zomboid",
				"rust",
				"tf2",
				"valheim",
			].sort()
		);
		for (const id of ["palworld", "satisfactory", "terraria"] as const) {
			expect(gameHasProbe(GAMES[id])).toBe(false);
		}
		// A game template is probed exactly when it names a query protocol.
		for (const game of templateGames()) {
			expect(gameHasProbe(game)).toBe(game.query !== "none");
		}
	});

	test("a game without a probe is refused instead of getting the Bedrock ping", async () => {
		const target = { host: "127.0.0.1", port: 9, timeoutMs: 50 };
		const ids = ["palworld", "satisfactory", "terraria"] as const;
		await Promise.all(
			ids.map((id) =>
				expect(probeGame(GAMES[id], target)).rejects.toThrow(
					"has no status probe"
				)
			)
		);
	});

	test("the probe asks the query port where the game has its own", () => {
		expect(probePort(GAMES.rust)).toBe(28_017);
		expect(gamePort(GAMES.rust)).toBe(28_015);
		expect(probePort(GAMES.valheim)).toBe(2457);
		expect(gamePort(GAMES.valheim)).toBe(2456);
		expect(probePort(GAMES["project-zomboid"])).toBe(16_261);
		expect(probePort(GAMES.gmod)).toBe(27_015);
		expect(probePort(GAMES["minecraft-java"])).toBe(25_565);
		expect(probePort(GAMES["minecraft-bedrock"])).toBe(19_132);
	});

	test("every game has a public port players connect to", () => {
		for (const game of GAME_LIST) {
			expect(gamePort(game)).toBeGreaterThan(0);
			expect(
				game.ports.some((port) => port.public && port.port === probePort(game))
			).toBe(true);
		}
	});
});
