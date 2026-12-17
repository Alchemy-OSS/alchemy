/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { OFFERED_GAME_LIST as GAME_LIST } from "@alchemy/shared/game-tier";
import { GAMES } from "@alchemy/shared/games";
import {
	formatCents,
	planSupportsGame,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";

import { GAME_SENTENCE_MAX_NAMES } from "../copy";
import {
	GAME_OG_COLORS,
	gameOgCard,
	pricingOgCard,
	ROOT_OG_COLORS,
	rootOgCard,
} from "./og";

const ANY_HOUR = /hour/i;

const THEME_DIR = join(
	import.meta.dir,
	"../../components/marketing/game-theme"
);
/** game-theme.css plus the per-game files in `themes/` (the more-games themes). */
const THEME_CSS = [
	join(THEME_DIR, "game-theme.css"),
	...readdirSync(join(THEME_DIR, "themes"))
		.filter((file) => file.endsWith(".css"))
		.map((file) => join(THEME_DIR, "themes", file)),
]
	.map((file) => readFileSync(file, "utf8"))
	.join("\n");

/** A custom property of the dark theme block of one game. */
function darkThemeValue(gameId: string, name: string): string | undefined {
	const start = THEME_CSS.indexOf(
		`html.dark:has([data-game-page="${gameId}"])`
	);
	if (start === -1) {
		return;
	}
	const block = THEME_CSS.slice(start, THEME_CSS.indexOf("}", start));
	return block.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,8})`))?.[1];
}

describe("game share cards", () => {
	test("use the colours of the game page theme", () => {
		for (const [gameId, colors] of Object.entries(GAME_OG_COLORS)) {
			expect(darkThemeValue(gameId, "background")).toBe(colors.background);
			expect(darkThemeValue(gameId, "foreground")).toBe(colors.foreground);
			expect(darkThemeValue(gameId, "primary")).toBe(colors.accent);
			expect(darkThemeValue(gameId, "muted-foreground")).toBe(colors.muted);
		}
	});

	test("every game with a page theme has share card colours", () => {
		for (const game of GAME_LIST) {
			if (darkThemeValue(game.id, "background")) {
				expect(GAME_OG_COLORS[game.id]).toBeDefined();
			}
		}
	});

	test("every game names itself and the cheapest plan that runs it", () => {
		for (const game of GAME_LIST) {
			const card = gameOgCard(game);
			const cheapest = Math.min(
				...SELLABLE_PLAN_LIST.filter((plan) =>
					planSupportsGame(plan, game)
				).map((plan) => plan.priceMonthlyCents)
			);
			expect(card.title).toBe(`${game.name} server hosting`);
			expect(card.footer).toContain(`from ${formatCents(cheapest)} a month`);
		}
	});

	test("a game without a theme falls back to the plain card", () => {
		const unthemed = { ...GAMES.cs2, id: "not-themed" as typeof GAMES.cs2.id };
		expect(gameOgCard(unthemed).colors).toEqual(ROOT_OG_COLORS);
	});

	test("no plan on sale means no price on any card", () => {
		expect(gameOgCard(GAMES.tf2, []).footer).not.toContain("$");
		expect(pricingOgCard([]).footer).not.toContain("$");
		expect(rootOgCard([]).footer).not.toContain("$");
		expect(rootOgCard([]).footer).not.toContain("Infinity");
	});
});

describe("root and pricing cards", () => {
	test("root names the first games, counts the rest and shows the lowest price", () => {
		const lowest = Math.min(
			...SELLABLE_PLAN_LIST.map((plan) => plan.priceMonthlyCents)
		);
		const { footer } = rootOgCard();
		const named = GAME_LIST.slice(0, GAME_SENTENCE_MAX_NAMES);
		for (const game of named) {
			expect(footer).toContain(game.shortName);
		}
		const rest = GAME_LIST.length - named.length;
		if (rest > 0) {
			expect(footer).toContain(`${rest} more`);
		}
		expect(footer).toContain(formatCents(lowest));
		// Every game is named when they all fit.
		const fewFooter = rootOgCard(SELLABLE_PLAN_LIST, named).footer;
		for (const game of named) {
			expect(fewFooter).toContain(game.shortName);
		}
		expect(fewFooter).not.toContain("more");
	});

	test("pricing says 'by the running hour' only on usage billing", () => {
		expect(pricingOgCard(SELLABLE_PLAN_LIST, true).footer).toContain(
			"monthly or by the running hour"
		);
		const monthly = pricingOgCard(SELLABLE_PLAN_LIST, false).footer;
		expect(monthly).not.toMatch(ANY_HOUR);
		expect(monthly).toContain("a month");
	});

	test("pricing counts the plans on sale", () => {
		expect(pricingOgCard().footer).toContain(
			`${SELLABLE_PLAN_LIST.length} plans`
		);
		const [one] = SELLABLE_PLAN_LIST;
		if (one) {
			expect(pricingOgCard([one]).footer).toContain("1 plan ·");
		}
	});
});
