/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { GAME_LIST, GAMES } from "@alchemy/shared/games";
import { TAGLINE } from "@alchemy/shared/github";
import { LEGAL_DOCUMENT_LIST } from "@alchemy/shared/legal";
import {
	formatCents,
	planSupportsGame,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";

import { legalConfig, legalPageView } from "../legal";
import { DESCRIPTION_MAX, fitText, type PageSeo, TITLE_MAX } from "./metadata";
import {
	gameSeo,
	gamesSeo,
	homeSeo,
	legalSeo,
	plansForGame,
	pricingSeo,
	STATUS_SEO,
	SUPPORT_SEO,
} from "./pages";

const FORBIDDEN = /trial|free tier|try (it )?free|for free/i;

const ANY_HOUR = /hour/i;
const HOURLY_PROMISE = /by the hour|running hour/i;

const allPages = (): PageSeo[] => [
	homeSeo(),
	pricingSeo(),
	gamesSeo(),
	...GAME_LIST.map((game) => gameSeo(game)),
	SUPPORT_SEO,
	STATUS_SEO,
	...LEGAL_DOCUMENT_LIST.map((doc) => {
		const view = legalPageView(doc.id, legalConfig({}), true);
		return legalSeo({
			path: doc.path,
			summary: view.summary,
			title: view.title,
		});
	}),
];

describe("public page titles and descriptions", () => {
	test("every page fits the search result limits", () => {
		for (const page of allPages()) {
			expect(page.title.length).toBeLessThanOrEqual(TITLE_MAX);
			expect(page.description.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
			expect(page.description.length).toBeGreaterThan(40);
		}
	});

	test("titles, descriptions and paths are unique", () => {
		const pages = allPages();
		for (const key of ["title", "description", "path"] as const) {
			const values = pages.map((page) => page[key]);
			expect(new Set(values).size).toBe(values.length);
		}
	});

	test("no page offers a trial or anything free", () => {
		for (const page of allPages()) {
			expect(page.title).not.toMatch(FORBIDDEN);
			expect(page.description).not.toMatch(FORBIDDEN);
		}
	});

	test("game pages lead with '<Game> Server Hosting' and link their own path", () => {
		for (const game of GAME_LIST) {
			const seo = gameSeo(game);
			expect(
				seo.title.startsWith(`${game.name} Server Hosting`) ||
					seo.title.startsWith(`${game.shortName} Server Hosting`)
			).toBe(true);
			expect(seo.path).toBe(`/games/${game.id}`);
		}
	});

	test("home says the headline and targets game server hosting", () => {
		// The tab title is the home headline; the search phrase is in the description.
		expect(homeSeo().title.startsWith(TAGLINE)).toBe(true);
		expect(homeSeo().description.toLowerCase()).toContain(
			"game server hosting"
		);
		expect(homeSeo().path).toBe("/");
	});
});

describe("prices come from the plan table", () => {
	test("a game names the cheapest plan that can run it", () => {
		for (const game of GAME_LIST) {
			const plans = plansForGame(game);
			const supported = SELLABLE_PLAN_LIST.filter((plan) =>
				planSupportsGame(plan, game)
			);
			expect(plans).toHaveLength(supported.length);
			const [cheapest] = plans;
			if (cheapest) {
				expect(gameSeo(game).description).toContain(
					formatCents(cheapest.priceMonthlyCents)
				);
			}
		}
	});

	test("a changed plan price shows up in home, pricing and game copy", () => {
		const cheap = SELLABLE_PLAN_LIST.map((plan) => ({
			...plan,
			priceMonthlyCents: plan.priceMonthlyCents + 1234,
		}));
		const lowest = Math.min(...cheap.map((plan) => plan.priceMonthlyCents));
		expect(homeSeo(cheap).description).toContain(formatCents(lowest));
		expect(pricingSeo(cheap).title).toContain(formatCents(lowest));
		expect(gameSeo(GAMES.cs2, cheap).description).toContain(
			formatCents(
				Math.min(
					...cheap
						.filter((plan) => planSupportsGame(plan, GAMES.cs2))
						.map((plan) => plan.priceMonthlyCents)
				)
			)
		);
	});

	test("pricing promises paying by the hour only on usage billing", () => {
		const hourly = pricingSeo(SELLABLE_PLAN_LIST, GAME_LIST, true);
		expect(hourly.description).toContain("or pay by the running hour");
		const monthly = pricingSeo(SELLABLE_PLAN_LIST, GAME_LIST, false);
		expect(monthly.description).not.toMatch(ANY_HOUR);
		expect(monthly.description).toContain("Flat monthly plans");
		for (const page of [homeSeo(), ...GAME_LIST.map((game) => gameSeo(game))]) {
			expect(page.description).not.toMatch(HOURLY_PROMISE);
		}
	});

	test("with no plan on sale no price is made up", () => {
		expect(gameSeo(GAMES.cs2, []).description).not.toContain("$");
		expect(pricingSeo([]).title).not.toContain("$");
		expect(homeSeo([]).description).not.toContain("$");
	});
});

describe("fitText", () => {
	test("takes the first candidate that fits", () => {
		expect(fitText(["a long one", "short"], 6)).toBe("short");
	});
	test("cuts the last candidate when none fits", () => {
		const cut = fitText(["x".repeat(20)], 10);
		expect(cut).toHaveLength(10);
		expect(cut.endsWith("...")).toBe(true);
	});
});
