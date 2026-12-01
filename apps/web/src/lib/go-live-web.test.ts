import { describe, expect, test } from "bun:test";

import type { PlanAvailabilityResponse } from "@alchemy/shared/availability";
import {
	formatCents,
	LOCATION_LIST,
	PLANS,
	PRICE_ZONES,
	planPricesIn,
	planPricesInZone,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";

import { ApiRequestError } from "./api";
import {
	capacityMessage,
	capacityUnavailable,
	planInStockAnywhere,
	planStock,
	regionGroups,
	soldOutSuggestions,
} from "./availability";
import { LEGAL_TEMPLATES } from "./legal-templates";
import { planPriceLabel } from "./plans-view";
import {
	citySummary,
	PRICE_ZONE_REGIONS,
	regionsSentence,
	zoneMonthlyPrices,
} from "./region-prices";

/** Blaze sold out in Nuremberg; Falkenstein, Helsinki and the US have it; Colossus everywhere. */
const blazeOutInNbg: Pick<PlanAvailabilityResponse, "plans"> = {
	plans: {
		blaze: ["fsn1", "hel1", "ash", "hil"],
		colossus: LOCATION_LIST.map((location) => location.id),
	},
};

describe("every region sells (go-live)", () => {
	test("every sellable plan can be deployed in all six regions", () => {
		for (const plan of SELLABLE_PLAN_LIST) {
			for (const location of LOCATION_LIST) {
				expect(planStock(plan, location.id)).toBe("available");
			}
		}
		expect(planStock(PLANS.titan, "fsn1")).toBe("not_offered");
	});

	test("live stock marks a region sold out, never closed", () => {
		expect(planStock(PLANS.blaze, "nbg1", blazeOutInNbg)).toBe("sold_out");
		expect(planStock(PLANS.blaze, "ash", blazeOutInNbg)).toBe("available");
		expect(planInStockAnywhere(PLANS.blaze, blazeOutInNbg)).toBe(true);
		expect(planInStockAnywhere(PLANS.blaze, { plans: {} })).toBe(false);
	});

	test("the region step offers all six regions, sold out ones marked", () => {
		const groups = regionGroups(PLANS.blaze, blazeOutInNbg);
		expect(groups.offered.map((option) => option.location.id).sort()).toEqual(
			LOCATION_LIST.map((location) => location.id).sort()
		);
		expect(groups.unavailable).toEqual([]);
		const stock = Object.fromEntries(
			groups.offered.map((option) => [option.location.id, option.stock])
		);
		expect(stock.nbg1).toBe("sold_out");
		expect(stock.sin).toBe("sold_out");
		expect(stock.hil).toBe("available");
		expect(regionGroups(undefined).offered).toHaveLength(LOCATION_LIST.length);
	});
});

describe("sold out, without an email form", () => {
	test("suggestions are worked out from live stock, nearest region first", () => {
		const options = soldOutSuggestions({
			availability: blazeOutInNbg,
			location: "nbg1",
			planId: "blaze",
			plans: SELLABLE_PLAN_LIST,
		});
		expect(options.map((option) => [option.kind, option.location])).toEqual([
			["same_plan_elsewhere", "fsn1"],
			["next_plan_here", "nbg1"],
		]);
		const [, bigger] = options;
		expect(bigger?.planId).toBe("colossus");
		expect(bigger?.priceMonthlyCents).toBe(
			planPricesIn(PLANS.colossus, "nbg1").priceMonthlyCents
		);
	});

	test("the API's own alternatives win; without stock data nothing is guessed", () => {
		const fromApi = [
			{
				kind: "next_plan_here" as const,
				location: "sin" as const,
				planId: "colossus" as const,
				...planPricesIn(PLANS.colossus, "sin"),
			},
		];
		expect(
			soldOutSuggestions({
				availability: blazeOutInNbg,
				details: {
					alternatives: fromApi,
					location: "sin",
					planId: "blaze",
					reason: "sold_out",
				},
				location: "sin",
				planId: "blaze",
				plans: SELLABLE_PLAN_LIST,
			})
		).toEqual(fromApi);
		expect(
			soldOutSuggestions({
				availability: undefined,
				location: "sin",
				planId: "blaze",
				plans: SELLABLE_PLAN_LIST,
			})
		).toEqual([]);
	});

	test("a 409 with alternatives is parsed and explained plainly", () => {
		const error = new ApiRequestError(409, "capacity_unavailable", "x", {
			alternatives: [
				{
					kind: "same_plan_elsewhere",
					location: "fsn1",
					planId: "blaze",
					priceHourlyCents: 19.5,
					priceMonthlyCents: 10_799,
				},
			],
			location: "nbg1",
			planId: "blaze",
			reason: "sold_out",
		});
		const details = capacityUnavailable(error);
		expect(details?.alternatives?.[0]?.location).toBe("fsn1");
		const message = details ? capacityMessage(details) : "";
		expect(message).toContain("Nuremberg");
		expect(message).toContain("Pick another region or a bigger plan");
		expect(
			capacityMessage({
				location: "sin",
				planId: "blaze",
				reason: "account_limit",
			})
		).toContain("try again");
		expect(capacityUnavailable(new Error("x"))).toBeNull();
	});

	test("an old API's closed-region refusal falls back to the plain error", () => {
		const error = new ApiRequestError(409, "capacity_unavailable", "x", {
			location: "ash",
			planId: "blaze",
			reason: "region_closed",
		});
		expect(capacityUnavailable(error)).toBeNull();
	});
});

describe("prices per region on the marketing pages", () => {
	test("each zone lists its cities, and every city appears once", () => {
		expect(PRICE_ZONE_REGIONS.map(({ zone }) => zone.id)).toEqual([
			"eu",
			"sin",
			"us",
		]);
		const sentence = regionsSentence();
		for (const location of LOCATION_LIST) {
			expect(sentence).toContain(location.city);
		}
		expect(sentence).toContain("(Europe)");
		expect(sentence).not.toContain("Singapore (Singapore)");
		expect(citySummary([])).toBe("");
	});

	test("prices come from the zone accessor, US and Singapore above Europe", () => {
		const line = zoneMonthlyPrices(PLANS.ember);
		for (const zone of Object.values(PRICE_ZONES)) {
			expect(line).toContain(
				`${zone.name} ${formatCents(planPricesInZone(PLANS.ember, zone.id).priceMonthlyCents)}`
			);
		}
		const eu = planPricesIn(PLANS.ember, "nbg1");
		const us = planPricesIn(PLANS.ember, "ash");
		expect(us.priceMonthlyCents).toBeGreaterThan(eu.priceMonthlyCents);
		expect(planPriceLabel(us, "subscription")).toBe(
			`${formatCents(us.priceMonthlyCents)}/mo`
		);
		expect(planPriceLabel(us, "usage")).toEndWith("/h");
	});
});

test("the privacy policy no longer collects emails to notify people of openings", () => {
	const privacy = JSON.stringify(LEGAL_TEMPLATES.privacy).toLowerCase();
	expect(privacy).not.toContain("asked to be notified");
	expect(privacy).not.toContain("notify you when");
});
