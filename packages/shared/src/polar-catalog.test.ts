import { describe, expect, test } from "bun:test";
import {
	PLANS,
	PRICE_ZONE_LIST,
	planPricesInZone,
	SELLABLE_PLAN_LIST,
} from "./plans";
import {
	planProductLines,
	planProductOf,
	planUsageMeters,
	polarSlugIn,
} from "./polar-catalog";

describe("Polar products and meters per price zone", () => {
	test("Europe keeps the plain slugs; other zones add the zone", () => {
		expect(polarSlugIn(PLANS.spark, "fsn1")).toBe("spark");
		expect(polarSlugIn(PLANS.spark, "hel1")).toBe("spark");
		expect(polarSlugIn(PLANS.spark, "sin")).toBe("spark-sin");
		expect(polarSlugIn(PLANS.colossus, "ash")).toBe("colossus-us");
		expect(polarSlugIn(PLANS.colossus, "hil")).toBe("colossus-us");
	});

	test("every sellable plan has a product in every zone, at the zone's monthly price", () => {
		const lines = planProductLines();
		for (const plan of SELLABLE_PLAN_LIST) {
			for (const zone of PRICE_ZONE_LIST) {
				expect(lines).toContainEqual({
					planId: plan.id,
					priceMonthlyCents: planPricesInZone(plan, zone.id).priceMonthlyCents,
					sellable: true,
					slug: polarSlugIn(plan, zone.locations[0] ?? "fsn1"),
					zone: zone.id,
				});
			}
		}
		const slugs = lines.map((line) => line.slug);
		expect(new Set(slugs).size).toBe(slugs.length);
	});

	test("one meter per plan, state and zone, priced per minute at the zone rate", () => {
		const meters = planUsageMeters();
		const usRunning = meters.find(
			(meter) =>
				meter.planId === "ember" &&
				meter.state === "running" &&
				meter.zone === "us"
		);
		expect(usRunning?.hourlyCents).toBe(
			planPricesInZone(PLANS.ember, "us").priceHourlyCents
		);
		expect(usRunning?.centsPerMinute).toBeCloseTo(17.8 / 60, 10);
		const keys = meters.map(
			(meter) => `${meter.planId}:${meter.state}:${meter.zone}`
		);
		expect(new Set(keys).size).toBe(keys.length);
		expect(meters).toHaveLength(SELLABLE_PLAN_LIST.length * 2 * 3 + 2 * 2 * 3);
	});

	test("a product id maps back to its plan and zone; unknown ids do not", () => {
		const products = { "ember-sin": "prod_es", spark: "prod_s" };
		expect(planProductOf(products, "prod_es")).toEqual({
			plan: PLANS.ember,
			zone: "sin",
		});
		expect(planProductOf(products, "prod_s")?.zone).toBe("eu");
		expect(planProductOf(products, "prod_other")).toBeNull();
	});
});
