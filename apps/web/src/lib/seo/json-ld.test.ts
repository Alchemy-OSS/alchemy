/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { GAME_LIST, GAMES } from "@alchemy/shared/games";
import { GITHUB_URL } from "@alchemy/shared/github";
import { planSupportsGame, SELLABLE_PLAN_LIST } from "@alchemy/shared/plans";

import { serializeJsonLd } from "../structured-data";
import { gameFaq, pricingFaq } from "./faq";
import {
	faqPageJsonLd,
	gameJsonLd,
	pricingJsonLd,
	siteJsonLd,
	softwareApplicationJsonLd,
} from "./json-ld";

const SITE = "https://alchemy.example";
// \b: "for Freeciv" is a game name, not a price.
const FORBIDDEN = /trial|for free\b|free tier/i;

type Node = Record<string, unknown>;

function graph(block: Node): Node[] {
	return block["@graph"] as Node[];
}

/** Every key and string value anywhere in a JSON-LD block. */
function walk(value: unknown, keys: string[] = [], texts: string[] = []) {
	if (typeof value === "string") {
		texts.push(value);
	} else if (Array.isArray(value)) {
		for (const item of value) {
			walk(item, keys, texts);
		}
	} else if (value && typeof value === "object") {
		for (const [key, inner] of Object.entries(value)) {
			keys.push(key);
			walk(inner, keys, texts);
		}
	}
	return { keys, texts };
}

const allBlocks = (): Node[] => [
	siteJsonLd(SITE),
	softwareApplicationJsonLd({
		description: "Home.",
		plans: SELLABLE_PLAN_LIST,
		siteUrl: SITE,
	}),
	pricingJsonLd(SELLABLE_PLAN_LIST, SITE),
	faqPageJsonLd(pricingFaq()),
	...GAME_LIST.flatMap((game) => [
		gameJsonLd({ game, plans: SELLABLE_PLAN_LIST, siteUrl: SITE }),
		faqPageJsonLd(gameFaq(game)),
	]),
];

describe("JSON-LD on every public page", () => {
	test("no ratings, reviews or trial wording anywhere", () => {
		for (const block of allBlocks()) {
			const { keys, texts } = walk(block);
			for (const banned of ["aggregateRating", "review", "reviewRating"]) {
				expect(keys).not.toContain(banned);
			}
			for (const text of texts) {
				expect(text).not.toMatch(FORBIDDEN);
			}
		}
	});

	test("serialized blocks cannot close the script tag", () => {
		const block = faqPageJsonLd([
			{ answer: "</script><script>alert(1)</script>", question: "Q?" },
		]);
		expect(serializeJsonLd(block)).not.toContain("<");
	});
});

describe("site-wide Organization and WebSite", () => {
	test("name the brand, the site, its logo and the GitHub repo", () => {
		const [organization, website] = graph(siteJsonLd(SITE));
		expect(organization?.["@type"]).toBe("Organization");
		expect(organization?.name).toBe("Alchemy");
		expect(organization?.url).toBe(SITE);
		expect(organization?.logo).toBe(`${SITE}/icon-512.png`);
		expect(organization?.sameAs).toEqual([GITHUB_URL]);
		expect(website?.["@type"]).toBe("WebSite");
		expect(website?.publisher).toEqual({ "@id": organization?.["@id"] });
	});
});

describe("offers carry the real plan prices", () => {
	test("home app: one offer per plan shown, not free", () => {
		const plans = SELLABLE_PLAN_LIST.slice(0, 2);
		const app = softwareApplicationJsonLd({
			description: "Home.",
			plans,
			siteUrl: SITE,
		});
		expect(app.isAccessibleForFree).toBe(false);
		expect(app.operatingSystem).toBe("Web");
		const offers = app.offers as Node[];
		expect(offers.map((offer) => offer.price)).toEqual(
			plans.map((plan) => (plan.priceMonthlyCents / 100).toFixed(2))
		);
		for (const offer of offers) {
			expect(offer.priceCurrency).toBe("USD");
			expect(offer.url).toBe(`${SITE}/pricing`);
		}
	});

	test("pricing: one Product per plan on sale, priced from the plan table", () => {
		const products = graph(pricingJsonLd(SELLABLE_PLAN_LIST, SITE));
		expect(products).toHaveLength(SELLABLE_PLAN_LIST.length);
		for (const [index, plan] of SELLABLE_PLAN_LIST.entries()) {
			const offer = products[index]?.offers as Node;
			expect(products[index]?.name).toContain(plan.name);
			expect(offer.price).toBe((plan.priceMonthlyCents / 100).toFixed(2));
			expect(offer.url).toBe(`${SITE}/pricing`);
		}
	});

	test("a changed price changes the offer", () => {
		const [first] = SELLABLE_PLAN_LIST;
		if (!first) {
			throw new Error("no plan on sale");
		}
		const products = graph(
			pricingJsonLd([{ ...first, priceMonthlyCents: 12_345 }], SITE)
		);
		const offer = products[0]?.offers as Node | undefined;
		expect(offer?.price).toBe("123.45");
	});
});

describe("game pages", () => {
	test("offers only the plans that can run the game", () => {
		for (const game of GAME_LIST) {
			const [product] = graph(
				gameJsonLd({ game, plans: SELLABLE_PLAN_LIST, siteUrl: SITE })
			);
			const supported = SELLABLE_PLAN_LIST.filter((plan) =>
				planSupportsGame(plan, game)
			);
			const offers = product?.offers as Node[];
			expect(product?.name).toBe(`${game.name} server hosting`);
			expect(product?.url).toBe(`${SITE}/games/${game.id}`);
			expect(offers.map((offer) => offer.name).toSorted()).toEqual(
				supported.map((plan) => plan.name).toSorted()
			);
		}
	});

	test("no plan on sale means no offers, not made-up ones", () => {
		const [product] = graph(
			gameJsonLd({ game: GAMES.cs2, plans: [], siteUrl: SITE })
		);
		expect(product?.offers).toEqual([]);
	});

	test("breadcrumbs run Home > Games > game and end on the page itself", () => {
		const [, breadcrumbs] = graph(
			gameJsonLd({ game: GAMES.tf2, plans: SELLABLE_PLAN_LIST, siteUrl: SITE })
		);
		const items = breadcrumbs?.itemListElement as Node[];
		expect(items.map((item) => item.name)).toEqual([
			"Home",
			"Games",
			GAMES.tf2.name,
		]);
		expect(items.map((item) => item.position)).toEqual([1, 2, 3]);
		expect(items.at(-1)?.item).toBe(`${SITE}/games/tf2`);
	});

	test("FAQPage repeats the visible questions and answers word for word", () => {
		const faq = gameFaq(GAMES["minecraft-java"]);
		const entities = faqPageJsonLd(faq).mainEntity as Node[];
		expect(entities).toHaveLength(faq.length);
		for (const [index, entry] of faq.entries()) {
			expect(entities[index]?.name).toBe(entry.question);
			const answer = entities[index]?.acceptedAnswer as Node | undefined;
			expect(answer?.text).toBe(entry.answer);
		}
	});
});
