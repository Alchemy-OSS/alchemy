import { describe, expect, test } from "bun:test";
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

describe("pricing card region rows", () => {
	test("Europe is the base; the US and Singapore show their add-on in both modes", () => {
		expect(cardRows("spark")).toEqual([
			["Europe", "Base price", "Base price", ""],
			["United States", "+$19.00/mo", "+$0.035/h", "3 vCPU (Europe 2)"],
			["Singapore", "+$11.00/mo", "+$0.02/h", ""],
		]);
		expect(cardRows("ember")).toEqual([
			["Europe", "Base price", "Base price", ""],
			["United States", "+$45.00/mo", "+$0.076/h", ""],
			["Singapore", "+$23.00/mo", "+$0.038/h", ""],
		]);
	});

	test("the US rows of the two largest plans note their smaller disks", () => {
		expect(cardRows("blaze")[1]).toEqual([
			"United States",
			"+$79.00/mo",
			"+$0.143/h",
			"240 GB system disk (Europe 320)",
		]);
		expect(cardRows("colossus")[1]).toEqual([
			"United States",
			"+$166.00/mo",
			"+$0.307/h",
			"360 GB system disk (Europe 640)",
		]);
	});

	test("every plan on sale has a row per zone, each with its cities", () => {
		for (const plan of SELLABLE_PLAN_LIST) {
			const rows = planZonePrices(plan);
			expect(rows.map((row) => row.zone.id)).toEqual(["eu", "us", "sin"]);
			expect(rows.map((row) => row.locations.map((l) => l.id))).toEqual([
				["fsn1", "hel1", "nbg1"],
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

	test("the regions FAQ names every city", () => {
		expect(regionCitiesSummary()).toBe(
			"Europe (Falkenstein, Nuremberg and Helsinki), the United States (Ashburn, VA and Hillsboro, OR) and Singapore"
		);
	});
});

describe("a server's price follows its location", () => {
	test("serverPlan prices the plan where the server runs", () => {
		expect(serverPlan({ location: "ash", planId: "spark" })).toMatchObject({
			priceMonthlyCents: 4899,
			vcpu: 3,
		});
		expect(
			serverPlan({ location: "sin", planId: "spark" })?.priceMonthlyCents
		).toBe(4099);
		expect(
			serverPlan({ location: "nbg1", planId: "spark" })?.priceMonthlyCents
		).toBe(2999);
		// Unknown location: the Europe plan.
		expect(serverPlan({ planId: "spark" })?.priceMonthlyCents).toBe(2999);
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
		expect(estimatedMonthlyCents({ ...server, location: "ash" })).toBe(4899);
		expect(estimatedMonthlyCents({ ...server, location: "fsn1" })).toBe(2999);
	});
});
