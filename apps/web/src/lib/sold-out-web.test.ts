/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import type { PlanAvailabilityResponse } from "@alchemy/shared/availability";
import { planPricesIn } from "@alchemy/shared/location-prices";
import {
	formatCents,
	PLANS,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";
import { NO_SALE_PAUSES } from "@alchemy/shared/sale-pauses";

import { ApiRequestError } from "./api-request";
import {
	capacityMessage,
	capacityUnavailable,
	soldOutSuggestions,
} from "./availability";
import { planPriceLabel } from "./plans-view";

const PER_HOUR = /\/h$/;

/** Blaze has stock only outside Helsinki, the one open region (pricing v3). */
const blazeOutInHel: Pick<PlanAvailabilityResponse, "plans"> = {
	plans: { blaze: ["fsn1", "nbg1", "sin"], colossus: ["hel1"] },
};

describe("sold out: what is in stock instead", () => {
	test("suggestions are worked out from live stock, never in a closed region", () => {
		const options = soldOutSuggestions({
			availability: blazeOutInHel,
			location: "hel1",
			planId: "blaze",
			plans: SELLABLE_PLAN_LIST,
			salePauses: NO_SALE_PAUSES,
		});
		// Germany has Blaze stock but is closed: only the bigger plan here.
		expect(options.map((option) => [option.kind, option.location])).toEqual([
			["next_plan_here", "hel1"],
		]);
		const [bigger] = options;
		expect(bigger?.planId).toBe("colossus");
		expect(bigger?.priceMonthlyCents).toBe(
			planPricesIn(PLANS.colossus, "hel1").priceMonthlyCents
		);
	});

	test("a plan paused by the price watch is left out", () => {
		expect(
			soldOutSuggestions({
				availability: blazeOutInHel,
				location: "hel1",
				planId: "blaze",
				plans: SELLABLE_PLAN_LIST,
				salePauses: {
					addons: [],
					plans: [{ planId: "colossus", zone: "eu" }],
				},
			}).map((option) => option.planId)
		).toEqual([]);
	});

	test("the API's own alternatives win; without stock data nothing is guessed", () => {
		const fromApi = [
			{
				kind: "next_plan_here" as const,
				location: "hel1" as const,
				planId: "colossus" as const,
				...planPricesIn(PLANS.colossus, "hel1"),
			},
		];
		expect(
			soldOutSuggestions({
				availability: blazeOutInHel,
				details: {
					alternatives: fromApi,
					location: "hel1",
					planId: "blaze",
					reason: "sold_out",
				},
				location: "hel1",
				planId: "blaze",
				plans: SELLABLE_PLAN_LIST,
				salePauses: NO_SALE_PAUSES,
			})
		).toEqual(fromApi);
		expect(
			soldOutSuggestions({
				availability: undefined,
				location: "hel1",
				planId: "blaze",
				plans: SELLABLE_PLAN_LIST,
				salePauses: NO_SALE_PAUSES,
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
		expect(message).toContain("a bigger plan");
		expect(message).toContain("waitlist");
	});

	test("today's closed-region refusal still parses, without alternatives", () => {
		const error = new ApiRequestError(409, "capacity_unavailable", "x", {
			location: "ash",
			planId: "blaze",
			reason: "region_closed",
		});
		const details = capacityUnavailable(error);
		expect(details?.reason).toBe("region_closed");
		expect(details?.alternatives).toBeUndefined();
	});

	test("one price label per billing mode", () => {
		const prices = planPricesIn(PLANS.blaze, "fsn1");
		expect(planPriceLabel(prices, "subscription")).toBe(
			`${formatCents(prices.priceMonthlyCents)}/mo`
		);
		expect(planPriceLabel(prices, "free")).toBe(
			`${formatCents(prices.priceMonthlyCents)}/mo`
		);
		expect(planPriceLabel(prices, "usage")).toMatch(PER_HOUR);
	});
});
