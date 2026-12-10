import { afterEach, describe, expect, it } from "bun:test";

import { STATIC_IP_ADDON } from "./addons";
import { planPricesIn } from "./location-prices";
import { PLAN_LIST, PLANS, SELLABLE_PLAN_LIST } from "./plans";
import {
	bookPlanPrices,
	currentPriceBook,
	formatPrice,
	installPriceBook,
	nextPriceStep,
	PLAN_PRICE_FIELDS,
	type PriceBook,
	priceBookDiff,
	priceLabel,
	roundPriceUp,
	SEED_PRICE_BOOK,
} from "./price-book";

const raised = (overrides: Partial<PriceBook>): PriceBook => ({
	...structuredClone(SEED_PRICE_BOOK),
	publishedAt: "2026-12-01T00:00:00.000Z",
	version: 1,
	...overrides,
});

afterEach(() => {
	installPriceBook(SEED_PRICE_BOOK);
});

describe("installPriceBook", () => {
	it("makes every reader of the plan table, and zone prices, follow the book", () => {
		installPriceBook(
			raised({
				plans: {
					...SEED_PRICE_BOOK.plans,
					spark: {
						priceHibernatedHourlyCents: 0.3,
						priceHourlyCents: 6.1,
						priceMonthlyCents: 3299,
					},
				},
			})
		);
		expect(PLANS.spark.priceMonthlyCents).toBe(3299);
		expect(
			PLAN_LIST.find((plan) => plan.id === "spark")?.priceHourlyCents
		).toBe(6.1);
		// Singapore's cap scales from the book's cap by Hetzner's cpx22 price
		// there over Helsinki's (26.49 / 16.49), rounded up to x.99.
		expect(planPricesIn(PLANS.spark, "sin").priceMonthlyCents).toBe(5399);
		expect(planPricesIn(PLANS.spark, "sin").priceHourlyCents).toBe(8.4);
		expect(currentPriceBook().version).toBe(1);
	});

	it("writes add-on prices into the catalog and the STATIC_IP_ADDON export", () => {
		installPriceBook(
			raised({
				addons: {
					"static-ip": { priceHourlyCents: 0.9, priceMonthlyCents: 599 },
				},
			})
		);
		expect(STATIC_IP_ADDON.priceMonthlyCents).toBe(599);
		expect(STATIC_IP_ADDON.priceHourlyCents).toBe(0.9);
	});

	it("keeps the lists cheapest first after a reprice", () => {
		installPriceBook(
			raised({
				plans: {
					...SEED_PRICE_BOOK.plans,
					spark: {
						priceHibernatedHourlyCents: 0.2,
						priceHourlyCents: 12,
						priceMonthlyCents: 6999,
					},
				},
			})
		);
		expect(SELLABLE_PLAN_LIST.map((plan) => plan.id)).toEqual([
			"ember",
			"spark",
			"blaze",
			"colossus",
		]);
	});

	it("ignores ids it does not know and keeps the seed for ids it lacks", () => {
		installPriceBook(
			raised({
				plans: {
					future: {
						priceHibernatedHourlyCents: 1,
						priceHourlyCents: 1,
						priceMonthlyCents: 999,
					},
				},
			})
		);
		expect(PLANS.spark.priceMonthlyCents).toBe(
			bookPlanPrices(SEED_PRICE_BOOK, "spark").priceMonthlyCents
		);
	});

	it("refuses a book with a non-positive price and keeps the installed one", () => {
		expect(() =>
			installPriceBook(
				raised({
					addons: {
						"static-ip": { priceHourlyCents: 0, priceMonthlyCents: 499 },
					},
				})
			)
		).toThrow();
		expect(currentPriceBook()).toEqual(SEED_PRICE_BOOK);
		expect(STATIC_IP_ADDON.priceHourlyCents).toBe(0.7);
	});
});

describe("price wording", () => {
	it("names a price the way a customer reads it", () => {
		expect(priceLabel("plan", "spark", "priceHibernatedHourlyCents")).toBe(
			"Small plan, per hour asleep"
		);
		expect(priceLabel("addon", "static-ip", "priceMonthlyCents")).toBe(
			`${STATIC_IP_ADDON.name}, per month`
		);
	});

	it("shows an hourly price to its own step and a monthly price in dollars", () => {
		expect(formatPrice(2999, "plan", "priceMonthlyCents")).toBe("$29.99");
		expect(formatPrice(5.5, "plan", "priceHourlyCents")).toBe("$0.055");
		expect(formatPrice(0.75, "addon", "priceHourlyCents")).toBe("$0.0075");
	});
});

describe("price rounding", () => {
	it("rounds a monthly price up to x.99", () => {
		const rounding = PLAN_PRICE_FIELDS.priceMonthlyCents;
		expect(roundPriceUp(2999, rounding)).toBe(2999);
		expect(roundPriceUp(3000, rounding)).toBe(3099);
		expect(roundPriceUp(2950.2, rounding)).toBe(2999);
		expect(nextPriceStep(2999, rounding)).toBe(3099);
	});

	it("rounds an hourly rate up to its step without float noise", () => {
		const rounding = PLAN_PRICE_FIELDS.priceHourlyCents;
		expect(roundPriceUp(5.5, rounding)).toBe(5.5);
		expect(roundPriceUp(5.51, rounding)).toBe(5.6);
		expect(roundPriceUp(0.1 + 0.2, rounding)).toBe(0.3);
		expect(nextPriceStep(5.5, rounding)).toBe(5.6);
	});
});

describe("priceBookDiff", () => {
	it("lists every raised price between two books, plans and add-ons", () => {
		const next = raised({});
		next.plans.spark = {
			...SEED_PRICE_BOOK.plans.spark,
			priceMonthlyCents: 3199,
		} as PriceBook["plans"][string];
		next.addons["static-ip"] = {
			...SEED_PRICE_BOOK.addons["static-ip"],
			priceMonthlyCents: 599,
		} as PriceBook["addons"][string];
		expect(priceBookDiff(SEED_PRICE_BOOK, next)).toEqual([
			{
				field: "priceMonthlyCents",
				id: "spark",
				kind: "plan",
				newCents: 3199,
				oldCents: SEED_PRICE_BOOK.plans.spark?.priceMonthlyCents ?? 0,
			},
			{
				field: "priceMonthlyCents",
				id: "static-ip",
				kind: "addon",
				newCents: 599,
				oldCents: SEED_PRICE_BOOK.addons["static-ip"]?.priceMonthlyCents ?? 0,
			},
		]);
	});

	it("compares against the seed for ids the older book lacks and skips unknown ids", () => {
		const older = raised({ addons: {}, plans: {} });
		const next = raised({});
		next.plans.retiredLongAgo = {
			priceHibernatedHourlyCents: 1,
			priceHourlyCents: 1,
			priceMonthlyCents: 99,
		};
		expect(priceBookDiff(older, next)).toEqual([]);
	});
});
