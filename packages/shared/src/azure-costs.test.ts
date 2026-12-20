import { describe, expect, test } from "bun:test";

import {
	AZURE_VM_HOURLY_USD,
	azurePlanChecks,
	azurePlanCosts,
	azureStandardSsdMonthlyUsd,
	azureStandardSsdTier,
	azureViolations,
	formatAzureViolations,
} from "./azure-costs";
import { AZURE_PLAN_SIZES, azureServerDiskGb } from "./azure-sizes";
import { AZURE_LOCATION_IDS, PRICE_ZONES } from "./locations";
import { getPlan, PLAN_LIST, type Plan } from "./plans";

/**
 * Issue #4: the price check costs Azure, where customer servers run since
 * 9 Dec 2026, at Azure's public list prices.
 */

const SPARK_EU_CAP_LINE =
	/^eu: spark monthly_cap in swedencentral, westeurope \(worst .* < 99\.9%\)$/;

const plan = (id: Plan["id"]): Plan => {
	const found = getPlan(id);
	if (!found) {
		throw new Error(`No plan ${id}`);
	}
	return found;
};

describe("Azure list-price costs", () => {
	test("issue #101: Performance plans run on non-burstable AMD D v6 sizes", () => {
		expect(AZURE_PLAN_SIZES).toEqual({
			blaze: "Standard_D4as_v6",
			ember: "Standard_D4als_v6",
			spark: "Standard_D2als_v6",
		});
	});

	test("every plan size has a VM price in every Azure region", () => {
		for (const size of Object.values(AZURE_PLAN_SIZES)) {
			for (const region of AZURE_LOCATION_IDS) {
				expect(AZURE_VM_HOURLY_USD[size ?? ""]?.[region]).toBeGreaterThan(0);
			}
		}
	});

	test("the OS disk is the smallest Standard SSD tier that holds it", () => {
		expect(azureStandardSsdTier(32)).toBe("E4");
		expect(azureStandardSsdTier(33)).toBe("E6");
		expect(azureStandardSsdTier(128)).toBe("E10");
		expect(azureStandardSsdTier(129)).toBe("E15");
		expect(azureStandardSsdTier(512)).toBe("E20");
		expect(azureStandardSsdTier(513)).toBeNull();
		for (const id of Object.keys(AZURE_PLAN_SIZES) as Plan["id"][]) {
			expect(
				azureStandardSsdTier(azureServerDiskGb(plan(id).volumeGb))
			).not.toBeNull();
		}
		expect(azureStandardSsdMonthlyUsd("E6", "westeurope")).toBe(4.8);
		expect(azureStandardSsdMonthlyUsd("E6", "australiaeast")).toBe(6.528);
		expect(azureStandardSsdMonthlyUsd("E15", "westeurope")).toBe(19.2);
		expect(azureStandardSsdMonthlyUsd("E15", "centralindia")).toBe(21.12);
	});

	test("issue #100: Small and Medium move to E10, Large to E15", () => {
		const tier = (id: Plan["id"]) =>
			azureStandardSsdTier(azureServerDiskGb(plan(id).volumeGb));
		expect([tier("spark"), tier("ember"), tier("blaze")]).toEqual([
			"E10",
			"E10",
			"E15",
		]);
	});

	test("a month is the VM, the static IP and the disk; asleep keeps disk and IP", () => {
		// Small in West Europe: D2als v6 $0.0972/h, IPv4 $0.005/h, E10 $9.60/mo
		// (32 GB system disk + 50 GB storage = 82 GB).
		const costs = azurePlanCosts(plan("spark"), "westeurope");
		expect(costs?.monthlyCents).toBeCloseTo(9.72 * 730 + 0.5 * 730 + 960, 6);
		expect(costs?.hibernatedHourlyCents).toBeCloseTo(0.5 + 960 / 730, 6);
		expect(costs?.runningHourlyCents).toBeCloseTo(9.72 + 0.5 + 960 / 730, 6);
		// No Azure size: not costed (and not sold in Azure regions).
		expect(azurePlanCosts(plan("colossus"), "westeurope")).toBeNull();
	});

	test("every sellable Azure plan is checked in every Azure region of each zone", () => {
		const checks = azurePlanChecks();
		const sizes = Object.keys(AZURE_PLAN_SIZES).filter(
			(id) => plan(id as Plan["id"]).sellable
		);
		const azureRegions = Object.values(PRICE_ZONES).flatMap((zone) =>
			zone.locations.filter((location) =>
				(AZURE_LOCATION_IDS as readonly string[]).includes(location)
			)
		);
		expect(checks).toHaveLength(sizes.length * azureRegions.length);
		const eu = checks.filter((check) => check.zone === "eu");
		expect(new Set(eu.map((check) => check.region))).toEqual(
			new Set(["swedencentral", "westeurope"])
		);
		// Each zone is checked at its own prices.
		const sparkEu = eu.find((check) => check.planId === "spark");
		const sparkUs = checks.find(
			(check) => check.zone === "us" && check.planId === "spark"
		);
		expect(sparkEu?.priceMonthlyCents).toBe(plan("spark").priceMonthlyCents);
		expect(sparkUs?.priceMonthlyCents).toBeGreaterThan(
			plan("spark").priceMonthlyCents
		);
	});

	test("a price far above the costs clears every floor", () => {
		const rich = PLAN_LIST.map((p) => ({
			...p,
			priceHibernatedHourlyCents: 1000,
			priceHourlyCents: 100_000,
			priceMonthlyCents: 10_000_000,
		}));
		expect(azureViolations(azurePlanChecks(rich))).toEqual([]);
	});

	test("violations name the zone, plan, metric and regions", () => {
		const checks = azurePlanChecks().filter(
			(check) => check.zone === "eu" && check.planId === "spark"
		);
		// A floor no price can reach: every metric of every region fails.
		const below = azureViolations(checks, 0.999, 0.999);
		expect(below).toHaveLength(checks.length * 3);
		expect(formatAzureViolations(below)[0]).toMatch(SPARK_EU_CAP_LINE);
	});
});
