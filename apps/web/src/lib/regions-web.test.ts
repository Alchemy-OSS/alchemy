import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { LAUNCH_LOCATIONS } from "@alchemy/shared/locations";
import {
	installOpenLocations,
	openZoneLocations,
} from "@alchemy/shared/open-locations";
import { PLANS, SELLABLE_PLAN_LIST } from "@alchemy/shared/plans";

import { estimatedMonthlyCents } from "@/lib/dashboard";
import {
	planZonePrices,
	regionCitiesSummary,
	serverPlan,
	zonePriceLabel,
	zoneSpecNotes,
} from "@/lib/plans-view";

/** Each zone row of a plan card: [zone, monthly label, hourly label, spec notes]. */
function cardRows(planId: keyof typeof PLANS) {
	return planZonePrices(PLANS[planId]).map((row) => [
		row.zone.name,
		zonePriceLabel(row, "monthly"),
		zonePriceLabel(row, "usage"),
		row.specNotes.join(" · "),
	]);
}

/**
 * The zone rows as they look once the operator opens the US and Singapore
 * (`OPEN_PRICE_ZONES=sin,us`): Europe still sells in Helsinki only, the
 * location its caps are costed on (pricing v3).
 */
beforeAll(() => {
	installOpenLocations(openZoneLocations(["eu", "us", "sin"]));
});

afterAll(() => {
	installOpenLocations(LAUNCH_LOCATIONS);
});

describe("pricing card region rows", () => {
	test("Europe is the base; the US and Singapore show their add-on in both modes", () => {
		expect(cardRows("spark")).toEqual([
			["Europe", "Base price", "Base price", ""],
			["United States", "+$23.00/mo", "+$0.036/h", "3 vCPU (Europe 2)"],
			["Singapore", "+$15.00/mo", "+$0.02/h", ""],
		]);
		expect(cardRows("ember")).toEqual([
			["Europe", "Base price", "Base price", ""],
			["United States", "+$47.00/mo", "+$0.076/h", ""],
			["Singapore", "+$28.00/mo", "+$0.038/h", ""],
		]);
	});

	test("the US rows of the two largest plans note their smaller disks", () => {
		expect(cardRows("blaze")[1]).toEqual([
			"United States",
			"+$89.00/mo",
			"+$0.144/h",
			"240 GB system disk (Europe 320)",
		]);
		expect(cardRows("colossus")[1]).toEqual([
			"United States",
			"+$185.00/mo",
			"+$0.307/h",
			"360 GB system disk (Europe 640)",
		]);
	});

	test("every plan on sale has a row per zone, each with its cities", () => {
		for (const plan of SELLABLE_PLAN_LIST) {
			const rows = planZonePrices(plan);
			expect(rows.map((row) => row.zone.id)).toEqual(["eu", "us", "sin"]);
			expect(rows.map((row) => row.locations.map((l) => l.id))).toEqual([
				["hel1"],
				["ash", "hil"],
				["sin"],
			]);
			expect(rows[0]?.extraMonthlyCents).toBe(0);
			// The asleep price is the same everywhere.
			for (const row of rows) {
				expect(row.plan.priceHibernatedHourlyCents).toBe(
					plan.priceHibernatedHourlyCents
				);
			}
		}
	});

	test("spec notes only list what differs", () => {
		const base = { diskGb: 80, vcpu: 2 };
		expect(zoneSpecNotes(base, base)).toEqual([]);
		expect(zoneSpecNotes(base, { diskGb: 40, vcpu: 3 })).toEqual([
			"3 vCPU (Europe 2)",
			"40 GB system disk (Europe 80)",
		]);
	});

	test("the regions FAQ names every open city", () => {
		expect(regionCitiesSummary()).toBe(
			"Europe (Helsinki), the United States (Ashburn, VA and Hillsboro, OR) and Singapore"
		);
		installOpenLocations(LAUNCH_LOCATIONS);
		try {
			expect(regionCitiesSummary()).toBe("Europe (Helsinki)");
			expect(
				planZonePrices(PLANS.spark).map((row) => row.zone.id)
			).toEqual(["eu"]);
		} finally {
			installOpenLocations(openZoneLocations(["eu", "us", "sin"]));
		}
	});
});

describe("a server's price follows its location", () => {
	test("serverPlan prices the plan where the server runs", () => {
		expect(serverPlan({ location: "ash", planId: "spark" })).toMatchObject({
			priceMonthlyCents: 4699,
			vcpu: 3,
		});
		expect(
			serverPlan({ location: "sin", planId: "spark" })?.priceMonthlyCents
		).toBe(3899);
		expect(
			serverPlan({ location: "nbg1", planId: "spark" })?.priceMonthlyCents
		).toBe(2399);
		// Unknown location: the Europe plan.
		expect(serverPlan({ planId: "spark" })?.priceMonthlyCents).toBe(2399);
		expect(serverPlan({ location: "ash", planId: "nope" })).toBeUndefined();
	});

	test("the dashboard estimate of a subscription uses the location's price", () => {
		const server: Parameters<typeof estimatedMonthlyCents>[0] = {
			billing: {
				currentPeriodEnd: null,
				mode: "subscription",
				subscriptionId: "sub_1",
			},
			planId: "spark",
			staticIp: false,
			status: "active",
			trial: null,
		};
		expect(estimatedMonthlyCents({ ...server, location: "ash" })).toBe(4699);
		expect(estimatedMonthlyCents({ ...server, location: "fsn1" })).toBe(2399);
	});
});
