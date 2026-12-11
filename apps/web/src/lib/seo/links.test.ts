/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { OFFERED_GAME_LIST as GAME_LIST } from "@alchemy/shared/game-tier";

import { gameDocsPath, otherGames } from "./links";

/** The docs app's content folder in this repo. */
const DOCS_CONTENT = join(import.meta.dir, "../../../../fumadocs/content/docs");

describe("internal links between game pages", () => {
	test("each game page links every other game and never itself", () => {
		for (const game of GAME_LIST) {
			const others = otherGames(game).map((other) => other.id);
			expect(others).not.toContain(game.id);
			expect(others).toHaveLength(GAME_LIST.length - 1);
		}
	});

	test("every game's docs link points at a page the docs app has", () => {
		for (const game of GAME_LIST) {
			const path = gameDocsPath(game);
			expect(path).toBe(`/docs/games/${game.id}`);
			expect(existsSync(join(DOCS_CONTENT, "games", `${game.id}.mdx`))).toBe(
				true
			);
		}
	});
});
