import { describe, expect, test } from "bun:test";
import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";

import { PICKER_GAMES } from "./game-catalog";
import { filterGames, gameCountText } from "./game-search";

const ids = (query: string) =>
	filterGames(OFFERED_GAME_LIST, query).map((game) => game.id);

describe("game search", () => {
	test("a blank search keeps every game in its order", () => {
		expect(filterGames(PICKER_GAMES, "")).toEqual([...PICKER_GAMES]);
		expect(filterGames(PICKER_GAMES, "   ")).toEqual([...PICKER_GAMES]);
	});

	test("a game is found by its short name, id and genre", () => {
		expect(ids("bedrock")).toContain("minecraft-bedrock");
		expect(ids("minecraft-bedrock")).toContain("minecraft-bedrock");
		expect(ids("survival")).toContain("valheim");
	});

	test("the game whose name starts with the search comes first", () => {
		expect(ids("val")[0]).toBe("valheim");
		expect(ids("VALHEIM")[0]).toBe("valheim");
	});

	test("every offered game is found by its own name", () => {
		for (const offered of OFFERED_GAME_LIST) {
			expect(filterGames(OFFERED_GAME_LIST, offered.name)).toContainEqual(
				offered
			);
		}
	});

	test("counts read plainly", () => {
		expect(gameCountText(1)).toBe("1 game");
		expect(gameCountText(0)).toBe("0 games");
		expect(gameCountText(12)).toBe("12 games");
	});
});
