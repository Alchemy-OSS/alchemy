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

/** A core game turned into a community game, for the filters. */
const community = (id: string): GameDefinition =>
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

	test("offeredGames drops community games and keeps the order", () => {
		const games = [GAMES.tf2, community("one"), GAMES.cs2, community("two")];
		expect(offeredGames(games).map((game) => game.id)).toEqual(["tf2", "cs2"]);
		expect(offeredGames([])).toEqual([]);
	});

	test("the offered list is the catalog without community games", () => {
		expect(OFFERED_GAME_LIST).toEqual(offeredGames(GAME_LIST));
		// No community game is registered while the server gate is not on
		// main (see apps/server/test/community-games.test.ts).
		expect(OFFERED_GAME_LIST).toHaveLength(GAME_LIST.length);
	});

	test("getOfferedGame finds offered games only", () => {
		expect(getOfferedGame("cs2")).toBe(GAMES.cs2);
		expect(getOfferedGame("css")).toBeUndefined();
		expect(getOfferedGame("__proto__")).toBeUndefined();
		expect(getOfferedGame("")).toBeUndefined();
	});
});
