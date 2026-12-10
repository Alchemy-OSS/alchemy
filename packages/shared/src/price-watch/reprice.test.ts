import { describe, expect, it } from "bun:test";

<<<<<<< origin/port/regions-1210
import { EUR_TO_USD_BUFFERED, grossMargin } from "../economics";
import { planPricesIn } from "../location-prices";
import { getPlan } from "../plans";
||||||| a627ddc0
import { EUR_TO_USD_BUFFERED, grossMargin } from "../economics";
import { getPlan, planPricesIn } from "../plans";
=======
import { capMargin, EUR_TO_USD_BUFFERED } from "../economics";
import { getPlan, planPricesIn } from "../plans";
>>>>>>> origin/merge/alchemy-1210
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
		expect(prices?.priceMonthlyCents).toBeGreaterThan(4299);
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
		expect(monthly?.metric).toBe("cap");
		expect(
			capMargin((monthly?.priceCents ?? 0) - 100, monthly?.costCents ?? 0)
		).toBeLessThan(
			targetMargin(
				{
					key: "plan:ember:eu:priceMonthlyCents",
					resumeAt: monthly?.resumeAt ?? 0,
				},
				seeds
			)
		);
		// Other plans keep their prices.
		expect(result?.book.plans.spark).toEqual(SEED_PRICE_BOOK.plans.spark);
		expect(result?.changes.every((change) => change.id === "ember")).toBe(true);
	});

	it("leaves prices alone when only a closed zone's costs rise", () => {
		// Singapore sells nothing yet, so it is not watched (pricing v3).
		const factor = scaleType("cpx22", ["sin"], 1.3);
		expect(
			repriceBook({ book: SEED_PRICE_BOOK, items: itemsFor(factor), now: NOW })
		).toBeNull();
	});

	it("raises the base price when only a non-base zone needs it, through planPricesIn", () => {
		// A Singapore cap item as the watch would build it once Singapore opens.
		const euCap = itemsFor(() => 1).find(
			(item) => item.key === "plan:spark:eu:priceMonthlyCents"
		);
		const plan = getPlan("spark");
		if (!(euCap && plan)) {
			throw new Error("no Europe cap item for spark");
		}
		const sinPrice = planPricesIn(plan, "sin").priceMonthlyCents;
		const costCents = sinPrice * 0.85;
		const sinCap = {
			...euCap,
			costCents,
			key: "plan:spark:sin:priceMonthlyCents",
			margin: capMargin(sinPrice, costCents),
			priceCents: sinPrice,
			unit: "plan:spark:sin",
			zone: "sin" as const,
		};
		expect(sinCap.margin).toBeLessThan(sinCap.resumeAt);
		const result = repriceBook({
			book: SEED_PRICE_BOOK,
			items: [sinCap],
			now: NOW,
		});
		const base = result?.book.plans.spark;
		if (!base) {
			throw new Error("spark was not repriced");
		}
		const newSin = planPricesIn({ ...plan, ...base }, "sin").priceMonthlyCents;
		expect(capMargin(newSin, costCents)).toBeGreaterThanOrEqual(
			sinCap.resumeAt - 1e-9
		);
		expect(base.priceMonthlyCents % 100).toBe(99);
		expect(result?.changes[0]?.zone).toBe("sin");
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
		expect(
			targetMargin(
				{ key: "unknown", resumeAt: REPRICE_MIN_MARGIN },
				new Map([["unknown", 0.05]])
			)
		).toBe(REPRICE_MIN_MARGIN);
		expect(
			targetMargin(
				{ key: "known", resumeAt: REPRICE_MIN_MARGIN },
				new Map([["known", 0.3]])
			)
		).toBe(0.3);
		// A monthly cap resumes at 3%, so its target can sit below the gross one.
		expect(
			targetMargin({ key: "cap", resumeAt: 0.03 }, new Map([["cap", 0.01]]))
		).toBe(0.03);
	});
});
