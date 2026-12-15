import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { GAMES } from "@alchemy/shared/games";
import { LAUNCH_LOCATIONS } from "@alchemy/shared/locations";
import { installOpenLocations } from "@alchemy/shared/open-locations";
import { type LocationId, PLANS } from "@alchemy/shared/plans";

import {
	defaultPlanFor,
	planOnSale,
	planRegionsLabel,
	plansOnSale,
	planZonePrices,
} from "@/lib/plans-view";

/** The buyer regions open on Azure (15 Dec 2026): Singapore is not yet granted. */
const AZURE_OPEN: LocationId[] = [
	"eastasia",
	"malaysiawest",
	"indonesiacentral",
	"centralindia",
	"australiaeast",
	"swedencentral",
	"northcentralus",
	"westus2",
];

beforeAll(() => {
	installOpenLocations(AZURE_OPEN);
});

afterAll(() => {
	installOpenLocations(LAUNCH_LOCATIONS);
});

describe("plans on sale in the Azure regions", () => {
	test("a plan with no Azure size is not on sale", () => {
		expect(planOnSale(PLANS.colossus)).toBe(false);
		expect(planOnSale(PLANS.spark)).toBe(true);
		expect(plansOnSale().map((plan) => plan.id)).toEqual([
			"spark",
			"ember",
			"blaze",
		]);
		expect(planRegionsLabel(PLANS.colossus)).toBe("Not on sale");
	});

	test("Helsinki alone still sells every Hetzner plan", () => {
		expect(planOnSale(PLANS.colossus, LAUNCH_LOCATIONS)).toBe(true);
		expect(
			plansOnSale(undefined, LAUNCH_LOCATIONS).map((plan) => plan.id)
		).toContain("colossus");
	});

	test("zone rows follow the open list they are given", () => {
		const rows = planZonePrices(PLANS.spark, AZURE_OPEN).map((row) => [
			row.zone.name,
			row.locations.map((location) => location.id).join(","),
		]);
		expect(rows).toEqual([
			["Europe", "swedencentral"],
			["United States", "northcentralus,westus2"],
			[
				"Asia-Pacific",
				"eastasia,malaysiawest,indonesiacentral,centralindia,australiaeast",
			],
		]);
		// Every zone runs the same Azure size, so no row notes a spec change.
		expect(
			planZonePrices(PLANS.blaze, AZURE_OPEN).flatMap((row) => row.specNotes)
		).toEqual([]);
		// The list passed in wins over the installed one.
		expect(
			planZonePrices(PLANS.spark, LAUNCH_LOCATIONS).map((row) => row.zone.name)
		).toEqual(["Europe"]);
	});

	test("the default plan is one on sale", () => {
		for (const game of Object.values(GAMES)) {
			const id = defaultPlanFor(game);
			if (id !== null) {
				expect(id).not.toBe("colossus");
			}
		}
	});
});
