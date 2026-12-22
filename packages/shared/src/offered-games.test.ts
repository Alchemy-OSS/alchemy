import { describe, expect, test } from "bun:test";

import { OFFERED_GAME_LIST } from "./game-tier";
import { OFFERED_GAMES } from "./offered-games";

describe("offered games", () => {
	test("the short list matches the catalog, in the same order", () => {
		const expected = OFFERED_GAME_LIST.map((game) => {
			const port = game.ports.find((p) => p.name === "game") ?? game.ports[0];
			return {
				firstBootMinutes: game.firstBootMinutes,
				id: game.id,
				name: game.name,
				port: port?.port,
				recommendedPlan: game.recommendedPlan,
				shortName: game.shortName,
			};
		});
		expect(OFFERED_GAMES as unknown).toEqual(expected);
	});
});
