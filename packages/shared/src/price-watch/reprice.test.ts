import { describe, expect, it } from "bun:test";

import { EUR_TO_USD_BUFFERED, grossMargin } from "../economics";
import { planPricesIn } from "../location-prices";
import { getPlan } from "../plans";
import { SEED_PRICE_BOOK } from "../price-book";
import { pricingBody, scaleType } from "./fixtures";
import { priceItems, pricingZoneEconomics } from "./items";
import { priceSetFromPricing, pricingFromPriceSet } from "./lines";
import {
	REPRICE_MIN_MARGIN,
	repriceBook,
	seedMargins,
	targetMargin,
} from "./reprice";

const NOW = new Date("2026-12-01T00:00:00.000Z");

function itemsFor(factor: (line: string) => number, book = SEED_PRICE_BOOK) {
	const response = pricingFromPriceSet(
		priceSetFromPricing(pricingBody({ factor }))
	);
	return priceItems(
		pricingZoneEconomics(response, {
			asOf: "2026-12-01",
			book,
			eurToUsd: EUR_TO_USD_BUFFERED,
		}),
		book
	);
}

describe("repriceBook", () => {
	it("does nothing while every item holds its seed margin", () => {
		expect(
			repriceBook({ book: SEED_PRICE_BOOK, items: itemsFor(() => 1), now: NOW })
		).toBeNull();
	});

	it("never lowers a price when costs fall", () => {
		expect(
			repriceBook({
				book: SEED_PRICE_BOOK,
				items: itemsFor(() => 0.8),
				now: NOW,
			})
		).toBeNull();
	});

	it("restores the seed margin of a plan with x.99 and step rounding", () => {
		const result = repriceBook({
			book: SEED_PRICE_BOOK,
			items: itemsFor(scaleType("cpx32", ["fsn1", "nbg1", "hel1"], 1.2)),
			now: NOW,
		});
		const prices = result?.book.plans.ember;
		expect(prices?.priceMonthlyCents).toBeGreaterThan(5799);
		expect((prices?.priceMonthlyCents ?? 0) % 100).toBe(99);
		const tenths = (prices?.priceHourlyCents ?? 0) * 10;
		expect(Math.abs(tenths - Math.round(tenths))).toBeLessThan(1e-9);
		const repriced = itemsFor(
			scaleType("cpx32", ["fsn1", "nbg1", "hel1"], 1.2),
			result?.book
		);
		const seeds = seedMargins();
		for (const item of repriced.filter(
			(entry) => entry.unit === "plan:ember:eu"
		)) {
			expect(item.margin).toBeGreaterThanOrEqual(
				targetMargin(item, seeds) - 1e-9
			);
		}
		// One dollar less would not restore it: the price is the lowest step.
		const monthly = repriced.find(
			(item) => item.key === "plan:ember:eu:priceMonthlyCents"
		);
		expect(
			grossMargin((monthly?.priceCents ?? 0) - 100, monthly?.costCents ?? 0)
		).toBeLessThan(
			targetMargin({ key: "plan:ember:eu:priceMonthlyCents" }, seeds)
		);
		// Other plans keep their prices.
		expect(result?.book.plans.spark).toEqual(SEED_PRICE_BOOK.plans.spark);
		expect(result?.changes.every((change) => change.id === "ember")).toBe(true);
	});

	it("raises the base price when only a non-base zone needs it, through planPricesIn", () => {
		const factor = scaleType("cpx22", ["sin"], 1.3);
		const result = repriceBook({
			book: SEED_PRICE_BOOK,
			items: itemsFor(factor),
			now: NOW,
		});
		const base = result?.book.plans.spark;
		const plan = getPlan("spark");
		if (!(base && plan)) {
			throw new Error("spark was not repriced");
		}
		const sin = itemsFor(factor, result.book).find(
			(item) => item.key === "plan:spark:sin:priceMonthlyCents"
		);
		expect(sin?.priceCents).toBe(
			planPricesIn({ ...plan, ...base }, "sin").priceMonthlyCents
		);
		expect(sin?.margin).toBeGreaterThanOrEqual(REPRICE_MIN_MARGIN);
		expect(
			result?.changes.find((change) => change.field === "priceMonthlyCents")
				?.zone
		).toBe("sin");
	});

	it("reprices an add-on with a Hetzner cost line", () => {
		const result = repriceBook({
			book: SEED_PRICE_BOOK,
			items: itemsFor((line) => (line.startsWith("floating_ip:") ? 1.4 : 1)),
			now: NOW,
		});
		expect(result?.book.addons["static-ip"]?.priceMonthlyCents).toBeGreaterThan(
			499
		);
		expect(
			(result?.book.addons["static-ip"]?.priceMonthlyCents ?? 0) % 100
		).toBe(99);
		expect(result?.book.addons["static-ip"]?.priceHourlyCents).toBeGreaterThan(
			0.7
		);
		expect(result?.book.version).toBe(SEED_PRICE_BOOK.version + 1);
	});

	it("targets at least the floor plus the band even when the seed margin was lower", () => {
		expect(targetMargin({ key: "unknown" }, new Map([["unknown", 0.05]]))).toBe(
			REPRICE_MIN_MARGIN
		);
		expect(targetMargin({ key: "known" }, new Map([["known", 0.3]]))).toBe(0.3);
	});
});
