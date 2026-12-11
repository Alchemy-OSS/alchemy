import { describe, expect, test } from "bun:test";

import {
	gameTier,
	getOfferedGame,
	isCommunityGame,
	OFFERED_GAME_LIST,
	offeredGames,
} from "./game-tier";
import {
	GAME_LIST,
	GAMES,
	type GameDefinition,
	GameDefinitionSchema,
} from "./games";
import { PASSED_GAME_IDS } from "./games-passed";

/** A core game under another id, for the filters. */
const unlisted = (id: string): GameDefinition =>
	({ ...GAMES.cs2, id, tier: "community" }) as GameDefinition;

describe("game tiers", () => {
	test("a game without a tier is full", () => {
		expect(gameTier({})).toBe("full");
		expect(gameTier({ tier: "full" })).toBe("full");
		expect(gameTier({ tier: "community" })).toBe("community");
		expect(isCommunityGame({})).toBe(false);
		expect(isCommunityGame({ tier: "community" })).toBe(true);
	});

	test("the definition schema takes the two tiers and nothing else", () => {
		for (const tier of ["full", "community"]) {
			expect(
				GameDefinitionSchema.safeParse({ ...GAMES.cs2, tier }).success
			).toBe(true);
		}
		expect(
			GameDefinitionSchema.safeParse({ ...GAMES.cs2, tier: "beta" }).success
		).toBe(false);
	});

	test("offeredGames keeps the passed games in their order", () => {
		const games = [GAMES.tf2, unlisted("one"), GAMES.cs2, GAMES.css];
		expect(offeredGames(games).map((game) => game.id)).toEqual(["tf2", "cs2"]);
		expect(offeredGames([])).toEqual([]);
	});

	test("the offered list is the catalog filtered by the passed list", () => {
		expect(OFFERED_GAME_LIST).toEqual(offeredGames(GAME_LIST));
		expect(OFFERED_GAME_LIST.map((game) => game.id).sort()).toEqual(
			[...PASSED_GAME_IDS].sort()
		);
		// The template games are registered but not offered.
		expect(GAME_LIST.length).toBeGreaterThan(OFFERED_GAME_LIST.length);
	});

	test("getOfferedGame finds offered games only", () => {
		expect(getOfferedGame("cs2")).toBe(GAMES.cs2);
		expect(getOfferedGame("css")).toBeUndefined();
		expect(getOfferedGame("__proto__")).toBeUndefined();
		expect(getOfferedGame("")).toBeUndefined();
	});
});
