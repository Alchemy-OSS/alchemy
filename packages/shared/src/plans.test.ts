import { afterEach, describe, expect, test } from "bun:test";

import {
	MIN_FULL_MONTH_NET_MARGIN,
	MIN_SELLABLE_MARGIN,
	MIN_USAGE_RATE_MARKUP,
	planCosts,
	planMargin,
	sellableZones,
	snapshotZoneEconomics,
} from "./economics";
import { GAMES } from "./games";
import { planServerTypeIn } from "./hetzner-offers";
import { installOpenLocations, isLocationOpen } from "./open-locations";
import { validatePlanChange } from "./plan-change";
import {
	ALL_LOCATIONS,
	EU_LOCATIONS,
	LOCATION_LIST,
	PLAN_LIST,
	PLANS,
	PRICE_ZONE_LIST,
	planAvailableIn,
	planBillableIn,
	priceZoneOf,
	SELLABLE_PLAN_LIST,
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

	test("every sellable plan runs on a current CPX type in Europe and Singapore, the first generation in the US", () => {
		expect(
			SELLABLE_PLAN_LIST.map((plan) => [
				plan.id,
				plan.hetznerServerType,
				planServerTypeIn(plan, "sin"),
				planServerTypeIn(plan, "ash"),
				planServerTypeIn(plan, "hil"),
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
			for (const location of EU_LOCATIONS) {
				expect(planServerTypeIn(plan, location)).toBe(plan.hetznerServerType);
			}
		}
	});

	test("every location has at least one plan", () => {
		for (const location of LOCATION_LIST) {
			expect(PLAN_LIST.some((plan) => planAvailableIn(plan, location.id))).toBe(
				true
			);
		}
	});

	test("planAvailableIn: every plan runs in every location", () => {
		for (const location of ALL_LOCATIONS) {
			expect(planAvailableIn(PLANS.spark, location)).toBe(true);
			expect(planAvailableIn(PLANS.inferno, location)).toBe(true);
		}
	});
});

describe("price zones", () => {
	afterEach(() => {
		installOpenLocations(EU_LOCATIONS);
	});

	test("every location is in exactly one zone", () => {
		for (const location of LOCATION_LIST) {
			const zones = PRICE_ZONE_LIST.filter((zone) =>
				zone.locations.includes(location.id)
			);
			expect(zones).toHaveLength(1);
			expect(priceZoneOf(location.id).id).toBe(zones[0]?.id ?? "eu");
		}
		expect(PRICE_ZONE_LIST.map((zone) => zone.name)).toEqual([
			"Europe",
			"United States",
			"Singapore",
		]);
	});

	test("Europe base prices are the ones in PLANS", () => {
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

	test("only open locations are billable: Europe until a zone is opened", () => {
		for (const location of ALL_LOCATIONS) {
			expect(planBillableIn(PLANS.colossus, location)).toBe(
				isLocationOpen(location)
			);
		}
		expect(planBillableIn(PLANS.colossus, "sin")).toBe(false);
		expect(
			validatePlanChange({
				current: PLANS.titan,
				game: GAMES.cs2,
				location: "sin",
				target: PLANS.colossus,
			})
		).toMatchObject({ code: "unavailable_in_location", ok: false });
	});

	test("every open location is billable, so plans can move anywhere they are sold", () => {
		installOpenLocations(ALL_LOCATIONS);
		for (const location of ALL_LOCATIONS) {
			expect(planBillableIn(PLANS.colossus, location)).toBe(true);
		}
		expect(
			validatePlanChange({
				current: PLANS.titan,
				game: GAMES.cs2,
				location: "sin",
				target: PLANS.colossus,
			}).ok
		).toBe(true);
		// The US runs cpx31 / cpx41: the VM is replaced on a plan change.
		expect(
			validatePlanChange({
				current: PLANS.ember,
				game: GAMES.cs2,
				location: "ash",
				target: PLANS.blaze,
			})
		).toMatchObject({ ok: true, serverTypeChanges: true });
	});

	test("every zone sells plans, has a cost snapshot and clears the margin gates", () => {
		expect(sellableZones().map((zone) => zone.id)).toEqual(["eu", "us", "sin"]);
		const checks = snapshotZoneEconomics();
		expect(checks.map((check) => check.zone.id)).toEqual(["eu", "us", "sin"]);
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
				expect(margin.usage.net).toBeGreaterThanOrEqual(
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

	test("US plans are costed on the US server types", () => {
		const us = snapshotZoneEconomics().find((check) => check.zone.id === "us");
		expect(
			us?.plans.filter((plan) => plan.sellable).map((p) => p.hetznerServerType)
		).toEqual(["cpx21", "cpx31", "cpx41", "cpx51"]);
	});
});
