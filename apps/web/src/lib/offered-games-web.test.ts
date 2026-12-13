/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import { SELLABLE_PLAN_LIST } from "@alchemy/shared/plans";

import { initialDeployState } from "@/app/deploy/deploy-state";
import { gamesInPickerOrder, PICKER_GAMES } from "@/lib/game-catalog";
import { routes } from "@/lib/routes";
import { homeSeo, pricingSeo } from "@/lib/seo/pages";
import { publicPages } from "@/lib/seo/sitemap";

/**
 * The wizard, the sitemap and the SEO copy list the offered games only, so
 * a community game never appears there (B5 game templates port).
 */
describe("public game lists of the web app", () => {
	test("the deploy wizard picks from the offered games", () => {
		expect(PICKER_GAMES).toEqual(gamesInPickerOrder(OFFERED_GAME_LIST));
		expect(gamesInPickerOrder()).toEqual([...PICKER_GAMES]);
	});

	test("a deep link to a game that is not offered selects no game", () => {
		const state = initialDeployState(new URLSearchParams("game=zps"));
		expect(state.draft.gameId).toBeNull();
		const offered = initialDeployState(new URLSearchParams("game=cs2"));
		expect(offered.draft.gameId).toBe("cs2");
	});

	test("the sitemap has one page per offered game", () => {
		const gamePages = publicPages()
			.map((page) => page.path)
			.filter((path) => path.startsWith("/games/"));
		expect(gamePages).toEqual(
			OFFERED_GAME_LIST.map((game) => routes.game(game.id))
		);
	});

	test("the home and pricing copy count the offered games", () => {
		expect(homeSeo()).toEqual(homeSeo(SELLABLE_PLAN_LIST, OFFERED_GAME_LIST));
		expect(pricingSeo()).toEqual(
			pricingSeo(SELLABLE_PLAN_LIST, OFFERED_GAME_LIST)
		);
	});
});
