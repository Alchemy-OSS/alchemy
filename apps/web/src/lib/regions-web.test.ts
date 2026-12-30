import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { GAMES } from "@alchemy/shared/games";
import { planInLocation } from "@alchemy/shared/location-prices";
import { LAUNCH_LOCATIONS } from "@alchemy/shared/locations";
import {
	installOpenLocations,
	openZoneLocations,
} from "@alchemy/shared/open-locations";
import { PLANS, SELLABLE_PLAN_LIST } from "@alchemy/shared/plans";

import {
	type DeployDraft,
	defaultVariables,
	withTrial,
} from "@/app/deploy/deploy-state";
import { estimatedMonthlyCents } from "@/lib/dashboard";
import { retiredPlanSuccessor } from "@/lib/panel/plan-change";
import {
	planRegionsLabel,
	planStepPriceNote,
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
			["Asia-Pacific", "+$15.00/mo", "+$0.02/h", ""],
		]);
		expect(cardRows("ember")).toEqual([
			["Europe", "Base price", "Base price", ""],
			["United States", "+$47.00/mo", "+$0.076/h", ""],
			["Asia-Pacific", "+$28.00/mo", "+$0.038/h", ""],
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
			"Europe (Helsinki), the United States (Ashburn, VA and Hillsboro, OR) and Asia-Pacific (Singapore)"
		);
		installOpenLocations(LAUNCH_LOCATIONS);
		try {
			expect(regionCitiesSummary()).toBe("Europe (Helsinki)");
			expect(planZonePrices(PLANS.spark).map((row) => row.zone.id)).toEqual([
				"eu",
			]);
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

describe("plans once the US and Singapore open", () => {
	test("a plan lists every open region", () => {
		expect(planRegionsLabel(PLANS.colossus)).toBe(
			"Europe, United States and Asia-Pacific"
		);
	});

	test("retired plans move to their successor in every open price zone", () => {
		const lookup = (id: string) => PLANS[id as "blaze" | "colossus"];
		// Europe is always billable, its closed locations included.
		expect(retiredPlanSuccessor(PLANS.inferno, lookup, "fsn1")?.id).toBe(
			"blaze"
		);
		expect(retiredPlanSuccessor(PLANS.inferno, lookup, "ash")?.id).toBe(
			"blaze"
		);
		expect(retiredPlanSuccessor(PLANS.titan, lookup, "sin")?.id).toBe(
			"colossus"
		);
		expect(
			retiredPlanSuccessor(PLANS.titan, () => undefined, "sin")
		).toBeNull();
	});

	test("the move off a retired plan shows the location's price (#215)", () => {
		const lookup = (id: string) => PLANS[id as "blaze" | "colossus"];
		const cents = (location: "fsn1" | "sin") =>
			retiredPlanSuccessor(PLANS.titan, lookup, location)?.priceMonthlyCents;
		expect(cents("fsn1")).toBe(PLANS.colossus.priceMonthlyCents);
		expect(cents("sin")).toBe(
			planInLocation(PLANS.colossus, "sin").priceMonthlyCents
		);
		expect(cents("sin")).not.toBe(cents("fsn1"));
	});

	test("a trial draft keeps an open US pick", () => {
		const draft: DeployDraft = {
			gameId: "minecraft-java",
			location: "ash",
			name: "My trial",
			planId: "blaze",
			variables: defaultVariables(GAMES["minecraft-java"]),
		};
		expect(withTrial(draft, true).location).toBe("ash");
	});

	test("the plan step names the open regions that cost more", () => {
		expect(planStepPriceNote(undefined, "subscription")).toBe(
			"Prices in Europe. The United States and Asia-Pacific cost more; the next step shows each region's price."
		);
		expect(planStepPriceNote({ city: "Ashburn, VA" }, "subscription")).toBe(
			"Prices in Ashburn, VA."
		);
		expect(planStepPriceNote({ city: "Singapore" }, "usage")).toStartWith(
			"Prices in Singapore. Billed per started hour"
		);
		installOpenLocations(openZoneLocations(["eu", "us"]));
		try {
			expect(planStepPriceNote(undefined, "free")).toBe(
				"Prices in Europe. The United States costs more; the next step shows each region's price."
			);
		} finally {
			installOpenLocations(openZoneLocations(["eu", "us", "sin"]));
		}
		// At launch Europe sells in Helsinki alone: no other region to name.
		installOpenLocations(LAUNCH_LOCATIONS);
		try {
			expect(planStepPriceNote(undefined, "subscription")).toBe(
				"Prices in Europe."
			);
		} finally {
			installOpenLocations(openZoneLocations(["eu", "us", "sin"]));
		}
	});
});
