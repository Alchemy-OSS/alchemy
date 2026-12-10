import { describe, expect, test } from "bun:test";

import {
	COST_ASSUMPTIONS,
	COST_ASSUMPTIONS_BY_ZONE,
	capMargin,
	capPriceFor,
	MIN_MONTHLY_CAP_MARGIN,
	MIN_USAGE_RATE_MARKUP,
	marginViolations,
	planCosts,
	planMargin,
	saleFeeCents,
	sellableZones,
	snapshotZoneEconomics,
	spotCostCents,
	WORST_CASE_SALE_FEES,
	worstCaseFeePct,
	zonePlans,
} from "./economics";
import { GAMES } from "./games";
import {
	CPX_LOCATIONS,
	EU_LOCATIONS,
	isLocationOpen,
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
			[5.5, 0.2, 2399],
			[9.9, 0.4, 4299],
			[19.5, 1, 8499],
			[36.9, 2, 15_999],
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
			[7.4, 0.27, 3199],
			[13.4, 0.54, 5799],
			[26.3, 1.35, 11_399],
			[49.8, 2.7, 21_599],
		]);
		expect(scalePlanPrices(PLANS.spark, 1.8).priceMonthlyCents).toBe(4299);
	});

	test("Europe sells in Helsinki only, the location the caps are costed on", () => {
		expect([...LAUNCH_LOCATIONS]).toEqual(["hel1"]);
		expect(isLocationOpen("hel1")).toBe(true);
		for (const location of ["fsn1", "nbg1", "sin", "ash", "hil"] as const) {
			expect(isLocationOpen(location)).toBe(false);
		}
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

	test("every zone with an open location has a cost snapshot and clears the margin gates", () => {
		expect(sellableZones().map((zone) => zone.id)).toEqual(["eu"]);
		const checks = snapshotZoneEconomics();
		expect(checks.map((check) => check.zone.id)).toEqual(["eu"]);
		for (const check of checks) {
			expect(check.violations).toEqual([]);
			for (const plan of check.plans.filter((item) => item.sellable)) {
				const margin = planMargin(plan, check.assumptions);
				const costs = planCosts(plan, check.assumptions);
				expect(margin.cap).toBeGreaterThanOrEqual(MIN_MONTHLY_CAP_MARGIN);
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

describe("monthly caps (pricing v3)", () => {
	test("the worst-case sale fees add up to at most 10.8% of the price + 50¢", () => {
		// Polar 5% and a non-US card 1.5%, both on the total with 27% VAT,
		// payouts and FX 1.5%, refund and dispute reserve 1%.
		expect(worstCaseFeePct()).toBeCloseTo(0.107_55, 6);
		expect(worstCaseFeePct()).toBeLessThanOrEqual(WORST_CASE_SALE_FEES.pct);
		expect(WORST_CASE_SALE_FEES.pct).toBe(0.108);
		expect(WORST_CASE_SALE_FEES.fixedCents).toBe(50);
		expect(WORST_CASE_SALE_FEES.costMarkup).toBe(1.02);
		expect(saleFeeCents(10_000)).toBeCloseTo(1130, 6);
	});

	test("Europe caps on the Helsinki snapshot match the price sheet", () => {
		const rows = SELLABLE_PLAN_LIST.map((plan) => {
			const costs = planCosts(plan, COST_ASSUMPTIONS);
			const spot = spotCostCents(costs.monthlyCents, COST_ASSUMPTIONS);
			return {
				costWithDrift: Math.round(spot * WORST_CASE_SALE_FEES.costMarkup),
				id: plan.id,
				margin: Math.round(capMargin(plan.priceMonthlyCents, spot) * 1000) / 10,
				price: plan.priceMonthlyCents,
			};
		});
		expect(rows).toEqual([
			{ costWithDrift: 1995, id: "spark", margin: 4, price: 2399 },
			{ costWithDrift: 3599, id: "ember", margin: 4.3, price: 4299 },
			{ costWithDrift: 7160, id: "blaze", margin: 4.4, price: 8499 },
			{ costWithDrift: 13_427, id: "colossus", margin: 5, price: 15_999 },
		]);
	});

	test("capPriceFor is the inverse of capMargin", () => {
		const price = capPriceFor(2000, 0.02);
		expect(capMargin(price, 2000)).toBeCloseTo(0.02, 9);
	});

	test("the gate blocks a cap under 2% after fees", () => {
		const spark = PLANS.spark;
		const spot = spotCostCents(
			planCosts(spark, COST_ASSUMPTIONS).monthlyCents,
			COST_ASSUMPTIONS
		);
		// The highest .99 price under 2%: one cent below the 2% price, at x.99.
		const at2 = capPriceFor(spot, MIN_MONTHLY_CAP_MARGIN);
		const below = Math.floor(Math.ceil(at2) / 100) * 100 - 1;
		expect(capMargin(below, spot)).toBeLessThan(MIN_MONTHLY_CAP_MARGIN);
		const violations = marginViolations(COST_ASSUMPTIONS, undefined, [
			{ ...spark, priceMonthlyCents: below },
		]);
		expect(violations).toContainEqual(
			expect.objectContaining({ metric: "monthly_cap", subject: "spark" })
		);
		expect(
			marginViolations(COST_ASSUMPTIONS, undefined, [spark]).filter(
				(violation) => violation.metric === "monthly_cap"
			)
		).toEqual([]);
	});
});
