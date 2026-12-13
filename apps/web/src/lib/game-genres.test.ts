import { describe, expect, test } from "bun:test";
import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";

import { GAME_GENRES, gameGenre } from "./game-genres";

describe("game genres", () => {
	test("every offered game has a genre, so the filter never hides one", () => {
		const missing = OFFERED_GAME_LIST.filter((game) => !gameGenre(game.id));
		expect(missing.map((game) => game.id)).toEqual([]);
	});

	test("every genre has an offered game, so no filter is empty", () => {
		for (const genre of GAME_GENRES) {
			expect(
				OFFERED_GAME_LIST.some((game) => gameGenre(game.id) === genre.id)
			).toBe(true);
		}
	});
});
