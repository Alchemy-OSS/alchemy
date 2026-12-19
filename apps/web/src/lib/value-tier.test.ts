import { describe, expect, test } from "bun:test";
import { getPlan } from "@alchemy/shared/plans";
import {
	VALUE_OFFERS,
	type ValueStockResponse,
	valueOfferDto,
} from "@alchemy/shared/value-tier";

import {
	chosenTier,
	defaultTier,
	tierPlan,
	valueCards,
	valueOfferHere,
} from "./value-tier";

function offer(planId: "ember" | "spark") {
	const found = VALUE_OFFERS[planId];
	if (!found) {
		throw new Error(`No Value offer for ${planId}`);
	}
	return valueOfferDto(found);
}

/** Small in stock in West Europe, sold but not in stock in East US; Medium in East US. */
const STOCK: ValueStockResponse = {
	checkedAt: "2026-12-19T00:00:00.000Z",
	offers: [offer("ember"), offer("spark")],
	stock: [
		{ inStock: true, location: "westeurope", planId: "spark" },
		{ inStock: false, location: "eastus", planId: "spark" },
		{ inStock: true, location: "eastus", planId: "ember" },
	],
};

describe("the default tier", () => {
	test("Value where it is in stock", () => {
		expect(defaultTier(STOCK, "spark", "westeurope")).toBe("value");
		expect(defaultTier(STOCK, "ember", "eastus")).toBe("value");
	});

	test("Performance where Value is sold but not in stock", () => {
		expect(defaultTier(STOCK, "spark", "eastus")).toBe("performance");
	});

	test("no tier where the plan or region has no Value offer", () => {
		expect(defaultTier(STOCK, "ember", "westeurope")).toBeNull();
		expect(defaultTier(STOCK, "blaze", "westeurope")).toBeNull();
		expect(defaultTier(STOCK, "spark", "hel1")).toBeNull();
		expect(defaultTier(STOCK, null, "westeurope")).toBeNull();
		expect(defaultTier(STOCK, "spark", null)).toBeNull();
	});

	test("no tier without a stock answer or when the API sells no Value", () => {
		const noOffers = { ...STOCK, offers: [] };
		expect(defaultTier(undefined, "spark", "westeurope")).toBeNull();
		expect(defaultTier(noOffers, "spark", "westeurope")).toBeNull();
	});
});

describe("the chosen tier", () => {
	test("a pick of Performance stays where Value is sold", () => {
		expect(chosenTier("performance", STOCK, "spark", "westeurope")).toBe(
			"performance"
		);
		expect(chosenTier("performance", STOCK, "blaze", "westeurope")).toBeNull();
	});

	test("Value only while it is in stock", () => {
		expect(chosenTier("value", STOCK, "spark", "westeurope")).toBe("value");
		expect(chosenTier("value", STOCK, "spark", "eastus")).toBe("performance");
	});

	test("no pick follows the default", () => {
		expect(chosenTier(undefined, STOCK, "spark", "westeurope")).toBe("value");
		expect(chosenTier(undefined, STOCK, "spark", "eastus")).toBe(
			"performance"
		);
	});
});

describe("the plan as sold on its tier", () => {
	const small = getPlan("spark");

	test("Value takes the offer's name, price and vCPU", () => {
		const here = valueOfferHere(STOCK, "spark", "westeurope");
		const plan = tierPlan(small, "value", here);
		expect(plan?.name).toBe("Value Small");
		expect(plan?.priceMonthlyCents).toBe(VALUE_OFFERS.spark?.priceMonthlyCents);
		expect(plan?.memoryMb).toBe(small?.memoryMb);
	});

	test("Performance and no tier keep the plan", () => {
		const here = valueOfferHere(STOCK, "spark", "westeurope");
		expect(tierPlan(small, "performance", here)).toBe(small);
		expect(tierPlan(small, null, null)).toBe(small);
	});
});

describe("the pricing page's Value cards", () => {
	test("cheapest first, with the cities that sell each", () => {
		const cards = valueCards(STOCK);
		expect(cards.map((card) => card.plan.id)).toEqual(["spark", "ember"]);
		expect(cards[0]?.cities).toHaveLength(2);
		expect(cards[1]?.cities).toHaveLength(1);
	});

	test("none when the API sells no Value", () => {
		expect(valueCards({ offers: [], stock: [] })).toEqual([]);
	});

	test("an offer with no region is left out", () => {
		const offers = [offer("spark")];
		expect(valueCards({ offers, stock: [] })).toEqual([]);
	});
});
