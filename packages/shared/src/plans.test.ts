import { describe, expect, test } from "bun:test";

import {
	COST_ASSUMPTIONS_BY_ZONE,
	MIN_FULL_MONTH_NET_MARGIN,
	MIN_SELLABLE_MARGIN,
	MIN_USAGE_RATE_MARKUP,
	planCosts,
	planMargin,
	sellableZones,
	snapshotZoneEconomics,
	zonePlans,
} from "./economics";
import { GAMES } from "./games";
import {
	CPX_LOCATIONS,
	EU_LOCATIONS,
	LAUNCH_LOCATIONS,
	LOCATION_LIST,
	locationPriceMultiplier,
	PLAN_LIST,
	PLANS,
	PRICE_ZONE_LIST,
	PRICE_ZONES,
	planAvailableIn,
	planBillableIn,
	planInLocation,
	planPricesIn,
	priceZoneOf,
	SELLABLE_PLAN_LIST,
	scalePlanPrices,
	validatePlanChange,
} from "./plans";

describe("plan locations", () => {
	test("cost-optimized CX plans are only offered in EU locations", () => {
		for (const plan of PLAN_LIST) {
			if (!plan.hetznerServerType.startsWith("cx")) {
				continue;
			}
			expect(plan.locations.length).toBeGreaterThan(0);
			for (const location of plan.locations) {
				expect(EU_LOCATIONS as readonly string[]).toContain(location);
			}
		}
	});

	test("every sellable plan runs on a current CPX type, where CPX is sold", () => {
		expect(
			SELLABLE_PLAN_LIST.map((plan) => [plan.id, plan.hetznerServerType])
		).toEqual([
			["spark", "cpx22"],
			["ember", "cpx32"],
			["blaze", "cpx42"],
			["colossus", "cpx62"],
		]);
		for (const plan of SELLABLE_PLAN_LIST) {
			expect(plan.locations).toEqual([...CPX_LOCATIONS]);
			expect(plan.dedicatedCpu).toBe(false);
		}
	});

	test("every location has at least one plan", () => {
		for (const location of LOCATION_LIST) {
			expect(PLAN_LIST.some((plan) => planAvailableIn(plan, location.id))).toBe(
				true
			);
		}
	});

	test("planAvailableIn", () => {
		expect(planAvailableIn(PLANS.spark, "fsn1")).toBe(true);
		expect(planAvailableIn(PLANS.spark, "sin")).toBe(true);
		expect(planAvailableIn(PLANS.spark, "ash")).toBe(false);
		expect(planAvailableIn(PLANS.inferno, "sin")).toBe(true);
	});
});

describe("price zones (pricing v2)", () => {
	test("every location is in exactly one zone", () => {
		for (const location of LOCATION_LIST) {
			const zones = PRICE_ZONE_LIST.filter((zone) =>
				zone.locations.includes(location.id)
			);
			expect(zones).toHaveLength(1);
			expect(priceZoneOf(location.id).id).toBe(zones[0]?.id ?? "eu");
		}
		expect(locationPriceMultiplier("nbg1")).toBe(1);
		expect(locationPriceMultiplier("hel1")).toBe(1);
		expect(locationPriceMultiplier("sin")).toBe(1.35);
		expect(locationPriceMultiplier("ash")).toBe(1.8);
	});

	test("Europe is the base: its prices are the ones in PLANS", () => {
		expect(PRICE_ZONES.eu.multiplier).toBe(1);
		for (const plan of PLAN_LIST) {
			expect(planInLocation(plan, "fsn1")).toEqual(plan);
		}
		expect(
			SELLABLE_PLAN_LIST.map((plan) => [
				plan.priceHourlyCents,
				plan.priceHibernatedHourlyCents,
				plan.priceMonthlyCents,
			])
		).toEqual([
			[5.5, 0.2, 2999],
			[9.9, 0.4, 5799],
			[19.5, 1, 10_799],
			[36.9, 2, 19_999],
		]);
	});

	test("Singapore prices are the base x 1.35, rounded as on the price sheet", () => {
		expect(
			SELLABLE_PLAN_LIST.map((plan) => {
				const prices = planPricesIn(plan, "sin");
				return [
					prices.priceHourlyCents,
					prices.priceHibernatedHourlyCents,
					prices.priceMonthlyCents,
				];
			})
		).toEqual([
			[7.4, 0.27, 3999],
			[13.4, 0.54, 7799],
			[26.3, 1.35, 14_499],
			[49.8, 2.7, 26_999],
		]);
		expect(scalePlanPrices(PLANS.spark, 1.8).priceMonthlyCents).toBe(5299);
	});

	test("billing charges base prices only, so only base-price locations are open", () => {
		for (const location of LAUNCH_LOCATIONS) {
			expect(locationPriceMultiplier(location)).toBe(1);
		}
	});

	test("a server cannot move to a plan where billing cannot charge the zone's price", () => {
		// cpx62 exists in Singapore, but only the Europe base price can be billed.
		expect(planAvailableIn(PLANS.colossus, "sin")).toBe(true);
		expect(planBillableIn(PLANS.colossus, "sin")).toBe(false);
		expect(planBillableIn(PLANS.colossus, "ash")).toBe(false);
		for (const location of EU_LOCATIONS) {
			expect(planBillableIn(PLANS.colossus, location)).toBe(true);
		}
		expect(
			validatePlanChange({
				current: PLANS.titan,
				game: GAMES.cs2,
				location: "sin",
				target: PLANS.colossus,
			})
		).toMatchObject({ code: "unavailable_in_location", ok: false });
		expect(
			validatePlanChange({
				current: PLANS.titan,
				game: GAMES.cs2,
				location: "nbg1",
				target: PLANS.colossus,
			}).ok
		).toBe(true);
	});

	test("every zone with a sellable plan has a cost snapshot and clears the margin gates", () => {
		expect(sellableZones().map((zone) => zone.id)).toEqual(["eu", "sin"]);
		const checks = snapshotZoneEconomics();
		expect(checks.map((check) => check.zone.id)).toEqual(["eu", "sin"]);
		for (const check of checks) {
			expect(check.violations).toEqual([]);
			for (const plan of check.plans.filter((item) => item.sellable)) {
				const margin = planMargin(plan, check.assumptions);
				const costs = planCosts(plan, check.assumptions);
				expect(margin.subscription.gross).toBeGreaterThanOrEqual(
					MIN_SELLABLE_MARGIN
				);
				expect(margin.subscription.net).toBeGreaterThanOrEqual(
					MIN_FULL_MONTH_NET_MARGIN
				);
				expect(plan.priceHourlyCents).toBeGreaterThanOrEqual(
					costs.runningHourlyCents * MIN_USAGE_RATE_MARKUP
				);
				expect(plan.priceHibernatedHourlyCents).toBeGreaterThanOrEqual(
					costs.hibernatedHourlyCents * MIN_USAGE_RATE_MARKUP
				);
			}
		}
	});

	test("the US zone has no sellable plan and no snapshot yet", () => {
		expect(zonePlans(PRICE_ZONES.us).some((plan) => plan.sellable)).toBe(false);
		expect(COST_ASSUMPTIONS_BY_ZONE.us).toBeUndefined();
	});
});
