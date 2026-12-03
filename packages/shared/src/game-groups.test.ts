import { describe, expect, test } from "bun:test";

import { GAME_GROUPS, GROUPED_GAME_IDS } from "./game-groups";
import { HOSTED_GAME_LIST } from "./game-templates";

describe("game groups", () => {
	test("every game is placed in exactly one group", () => {
		const ids = HOSTED_GAME_LIST.map((game) => game.id).sort();
		expect([...GROUPED_GAME_IDS].sort()).toEqual(ids);
	});

	test("no fallback group while every game is placed", () => {
		expect(GAME_GROUPS.map((group) => group.id)).not.toContain("more");
	});

	test("groups stay short", () => {
		for (const group of GAME_GROUPS) {
			expect(group.games.length).toBeLessThanOrEqual(6);
		}
	});
});
