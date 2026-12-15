import { afterEach, describe, expect, test } from "bun:test";
import { azurePlanSize } from "./azure-sizes";
import {
	COST_ASSUMPTIONS,
	MIN_MONTHLY_CAP_MARGIN,
	MIN_USAGE_RATE_MARKUP,
	marginViolations,
	planCosts,
	planMargin,
	sellableZones,
	snapshotZoneEconomics,
	spotCostCents,
} from "./economics";
import { GAMES } from "./games";
import { planServerTypeIn } from "./hetzner-offers";
import { AZURE_LOCATION_IDS, HETZNER_LOCATION_IDS } from "./locations";
import { installOpenLocations, isLocationOpen } from "./open-locations";
import { validatePlanChange } from "./plan-change";
import {
	ALL_LOCATIONS,
	EU_LOCATIONS,
	LAUNCH_LOCATIONS,
	LOCATION_LIST,
	PLAN_LIST,
	PLANS,
	PRICE_ZONE_LIST,
	planAvailableIn,
	planBillableIn,
	priceZoneOf,
	SELLABLE_PLAN_LIST,
} from "./plans";
import {
	capMargin,
	capPriceFor,
	saleFeeCents,
	WORST_CASE_SALE_FEES,
	worstCaseFeePct,
} from "./sale-fees";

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
			// Azure regions: every plan with an Azure size (not Extra Large).
			expect(plan.locations).toEqual([
				...HETZNER_LOCATION_IDS,
				...(azurePlanSize(plan) ? AZURE_LOCATION_IDS : []),
			]);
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

	test("planAvailableIn: every plan runs in every Hetzner location, plans with an Azure size in every Azure region", () => {
		for (const location of HETZNER_LOCATION_IDS) {
			expect(planAvailableIn(PLANS.spark, location)).toBe(true);
			expect(planAvailableIn(PLANS.inferno, location)).toBe(true);
		}
		for (const location of AZURE_LOCATION_IDS) {
			expect(planAvailableIn(PLANS.spark, location)).toBe(true);
			expect(planAvailableIn(PLANS.blaze, location)).toBe(true);
			expect(planAvailableIn(PLANS.colossus, location)).toBe(false);
		}
	});
});

describe("price zones", () => {
	afterEach(() => {
		installOpenLocations(LAUNCH_LOCATIONS);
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
			[5.5, 0.2, 2399],
			[9.9, 0.4, 4299],
			[19.5, 1, 8499],
			[36.9, 2, 15_999],
		]);
	});

	test("Europe sells in Helsinki only, the location the caps are costed on", () => {
		expect([...LAUNCH_LOCATIONS]).toEqual(["hel1"]);
		expect(isLocationOpen("hel1")).toBe(true);
		for (const location of ["fsn1", "nbg1", "sin", "ash", "hil"] as const) {
			expect(isLocationOpen(location)).toBe(false);
		}
	});

	test("only open price zones are billable: Europe until a zone is opened", () => {
		// Existing servers in Nuremberg and Falkenstein are still billed at
		// Europe's prices; the API refuses their plan changes as region_closed.
		for (const location of HETZNER_LOCATION_IDS) {
			expect(planBillableIn(PLANS.colossus, location)).toBe(
				priceZoneOf(location).id === "eu"
			);
		}
		for (const location of AZURE_LOCATION_IDS) {
			expect(planBillableIn(PLANS.spark, location)).toBe(
				priceZoneOf(location).id === "eu"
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
		installOpenLocations([...HETZNER_LOCATION_IDS, ...AZURE_LOCATION_IDS]);
		for (const location of HETZNER_LOCATION_IDS) {
			expect(planBillableIn(PLANS.colossus, location)).toBe(true);
		}
		for (const location of AZURE_LOCATION_IDS) {
			expect(planBillableIn(PLANS.spark, location)).toBe(true);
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

	test("only zones with an open location are gated: Europe today", () => {
		expect(sellableZones().map((zone) => zone.id)).toEqual(["eu"]);
		expect(snapshotZoneEconomics().map((check) => check.zone.id)).toEqual([
			"eu",
		]);
	});

	test("every zone, once opened, has a cost snapshot and clears the margin gates", () => {
		installOpenLocations(ALL_LOCATIONS);
		expect(sellableZones().map((zone) => zone.id)).toEqual(["eu", "us", "sin"]);
		const checks = snapshotZoneEconomics();
		expect(checks.map((check) => check.zone.id)).toEqual(["eu", "us", "sin"]);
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

	test("US plans are costed on the US server types", () => {
		installOpenLocations(ALL_LOCATIONS);
		const us = snapshotZoneEconomics().find((check) => check.zone.id === "us");
		expect(
			us?.plans.filter((plan) => plan.sellable).map((p) => p.hetznerServerType)
		).toEqual(["cpx21", "cpx31", "cpx41", "cpx51"]);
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
		const { spark } = PLANS;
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
