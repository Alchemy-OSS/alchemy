import { describe, expect, test } from "bun:test";

import { COST_ASSUMPTIONS_BY_ZONE } from "./cost-snapshots";
import {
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
	ALL_LOCATIONS,
	EU_LOCATIONS,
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
	planPricesInZone,
	planSellableIn,
	priceZoneOf,
	SELLABLE_PLAN_LIST,
	scalePlanPrices,
	serverTypeIn,
	US_LOCATIONS,
	validatePlanChange,
} from "./plans";
import {
	FIRST_GEN_CPX_SPECS,
	smallestServerTypeFor,
} from "./server-type-specs";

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

	test("every sellable plan runs on a current CPX type, and on the first CPX generation in the US", () => {
		expect(
			SELLABLE_PLAN_LIST.map((plan) => [
				plan.id,
				serverTypeIn(plan, "nbg1"),
				serverTypeIn(plan, "sin"),
				serverTypeIn(plan, "ash"),
				serverTypeIn(plan, "hil"),
			])
		).toEqual([
			["spark", "cpx22", "cpx22", "cpx21", "cpx21"],
			["ember", "cpx32", "cpx32", "cpx31", "cpx31"],
			["blaze", "cpx42", "cpx42", "cpx41", "cpx41"],
			["colossus", "cpx62", "cpx62", "cpx51", "cpx51"],
		]);
		for (const plan of SELLABLE_PLAN_LIST) {
			expect(plan.locations).toEqual([...ALL_LOCATIONS]);
			expect(plan.dedicatedCpu).toBe(false);
		}
	});

	test("each US type is the smallest first generation CPX with the plan's vCPUs and memory", () => {
		for (const plan of SELLABLE_PLAN_LIST) {
			for (const location of US_LOCATIONS) {
				const type = serverTypeIn(plan, location);
				expect(type).toBe(smallestServerTypeFor(plan) ?? "none");
				const spec = FIRST_GEN_CPX_SPECS[type];
				expect(spec?.memoryMb).toBe(plan.memoryMb);
				expect(spec?.vcpu).toBeGreaterThanOrEqual(plan.vcpu);
			}
		}
		expect(
			smallestServerTypeFor({ memoryMb: 65_536, vcpu: 2 })
		).toBeUndefined();
	});

	test("a US plan shows the size of the type it runs on, with the same Volume", () => {
		const spark = planInLocation(PLANS.spark, "ash");
		expect(spark).toMatchObject({
			diskGb: 80,
			hetznerServerType: "cpx21",
			memoryMb: PLANS.spark.memoryMb,
			vcpu: 3,
			volumeGb: PLANS.spark.volumeGb,
		});
		expect(planInLocation(PLANS.blaze, "hil").diskGb).toBe(240);
		expect(planInLocation(PLANS.titan, "ash").hetznerServerType).toBe("ccx33");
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
		expect(planAvailableIn(PLANS.spark, "ash")).toBe(true);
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

	test("US prices are the base x 1.8", () => {
		expect(
			SELLABLE_PLAN_LIST.map((plan) => {
				const prices = planPricesInZone(plan, "us");
				return [
					prices.priceHourlyCents,
					prices.priceHibernatedHourlyCents,
					prices.priceMonthlyCents,
				];
			})
		).toEqual([
			[9.9, 0.36, 5299],
			[17.8, 0.72, 10_399],
			[35.1, 1.8, 19_399],
			[66.4, 3.6, 35_899],
		]);
		expect(planPricesIn(PLANS.ember, "hil")).toEqual(
			planPricesInZone(PLANS.ember, "us")
		);
	});

	test("every location of every sellable plan is sold and billed at its zone price", () => {
		for (const plan of SELLABLE_PLAN_LIST) {
			for (const location of plan.locations) {
				expect(planSellableIn(plan, location)).toBe(true);
				expect(planBillableIn(plan, location)).toBe(true);
				expect(planInLocation(plan, location)).toMatchObject(
					planPricesInZone(plan, priceZoneOf(location).id)
				);
			}
		}
	});

	test("plan changes work in every zone, but never to a type missing there", () => {
		for (const location of ["sin", "ash", "nbg1"] as const) {
			expect(
				validatePlanChange({
					current: PLANS.titan,
					game: GAMES.cs2,
					location,
					target: PLANS.colossus,
				}).ok
			).toBe(true);
		}
		expect(
			validatePlanChange({
				current: PLANS.spark,
				game: GAMES.cs2,
				location: "ash",
				target: { ...PLANS.colossus, locations: [...EU_LOCATIONS] },
			})
		).toMatchObject({ code: "unavailable_in_location", ok: false });
	});

	test("every zone has a cost snapshot and clears the margin gates", () => {
		expect(sellableZones().map((zone) => zone.id)).toEqual(["eu", "sin", "us"]);
		const checks = snapshotZoneEconomics();
		expect(checks.map((check) => check.zone.id)).toEqual(["eu", "sin", "us"]);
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

	test("the US check costs each plan on its first generation type", () => {
		const us = zonePlans(PRICE_ZONES.us).filter((plan) => plan.sellable);
		expect(us.map((plan) => plan.hetznerServerType)).toEqual([
			"cpx21",
			"cpx31",
			"cpx41",
			"cpx51",
		]);
		const costs = COST_ASSUMPTIONS_BY_ZONE.us;
		for (const plan of us) {
			expect(costs?.serverTypes[plan.hetznerServerType]).toBeDefined();
		}
	});
});
