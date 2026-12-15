import { describe, expect, test } from "bun:test";

import { planPricesIn } from "./location-prices";
import { type LocationId, PLANS, SELLABLE_PLAN_LIST } from "./plans";
import { installSalePauses, NO_SALE_PAUSES } from "./sale-pauses";
import { nearestLocations, soldOutAlternatives } from "./sold-out";

const stock = (plans: Record<string, LocationId[]>) => ({ plans });

describe("sold-out alternatives", () => {
	test("regions of the same price zone come first, then the nearest", () => {
		expect(nearestLocations("fsn1")).toEqual([
			"nbg1",
			"hel1",
			"ash",
			"hil",
			"sin",
		]);
		expect(nearestLocations("hel1").slice(0, 2)).toEqual(["fsn1", "nbg1"]);
		expect(nearestLocations("ash")[0]).toBe("hil");
		// An Azure region suggests only Azure regions, Asia-Pacific first.
		expect(nearestLocations("southeastasia").slice(0, 2)).toEqual([
			"malaysiawest",
			"indonesiacentral",
		]);
		expect(nearestLocations("southeastasia")).not.toContain("sin");
	});

	test("the next plan up here, priced there; never the same plan in a closed region", () => {
		// Pricing v3: Helsinki is the one open region, so Germany's stock
		// is never offered (its costs are above the Helsinki caps).
		const alternatives = soldOutAlternatives({
			availability: stock({
				blaze: ["hel1"],
				ember: ["sin", "fsn1", "nbg1"],
			}),
			location: "hel1",
			planId: "ember",
		});
		expect(alternatives).toEqual([
			{
				kind: "next_plan_here",
				location: "hel1",
				planId: "blaze",
				priceHourlyCents: planPricesIn(PLANS.blaze, "hel1").priceHourlyCents,
				priceMonthlyCents: planPricesIn(PLANS.blaze, "hel1").priceMonthlyCents,
			},
		]);
	});

	test("a closed region is never offered, even when it has stock", () => {
		expect(
			soldOutAlternatives({
				availability: stock({ ember: ["sin", "ash", "hil", "fsn1", "nbg1"] }),
				location: "hel1",
				planId: "ember",
			})
		).toEqual([]);
		// Asked about a closed region itself: nothing bigger is sold there,
		// the same plan in the open region is.
		expect(
			soldOutAlternatives({
				availability: stock({ blaze: ["sin"], ember: ["hel1"] }),
				location: "sin",
				planId: "ember",
			})
		).toEqual([
			{
				kind: "same_plan_elsewhere",
				location: "hel1",
				planId: "ember",
				priceHourlyCents: planPricesIn(PLANS.ember, "hel1").priceHourlyCents,
				priceMonthlyCents: planPricesIn(PLANS.ember, "hel1").priceMonthlyCents,
			},
		]);
	});

	test("a plan the price watch paused in the zone is never offered", () => {
		const pauses = {
			addons: [],
			plans: [
				{ planId: "ember", zone: "eu" },
				{ planId: "blaze", zone: "eu" },
			],
		};
		const alternatives = soldOutAlternatives({
			availability: stock({
				blaze: ["hel1"],
				colossus: ["hel1"],
				ember: ["fsn1"],
			}),
			location: "hel1",
			planId: "ember",
			salePauses: pauses,
		});
		expect(alternatives).toEqual([
			expect.objectContaining({ kind: "next_plan_here", planId: "colossus" }),
		]);
		// Without an explicit list the installed pause list is read.
		installSalePauses(pauses);
		try {
			expect(
				soldOutAlternatives({
					availability: stock({ ember: ["hel1"] }),
					location: "sin",
					planId: "ember",
				})
			).toEqual([]);
		} finally {
			installSalePauses(NO_SALE_PAUSES);
		}
	});

	test("skips sold-out bigger plans and plans outside the offered list", () => {
		const colossusUp = soldOutAlternatives({
			availability: stock({ colossus: ["hel1"] }),
			location: "hel1",
			planId: "spark",
		});
		expect(colossusUp).toEqual([
			expect.objectContaining({ kind: "next_plan_here", planId: "colossus" }),
		]);
		const limited = soldOutAlternatives({
			availability: stock({ colossus: ["hel1"] }),
			location: "hel1",
			planId: "spark",
			plans: SELLABLE_PLAN_LIST.filter((plan) => plan.id !== "colossus"),
		});
		expect(limited).toEqual([]);
	});

	test("nothing to offer: everything sold out, or a plan that is not on offer", () => {
		expect(
			soldOutAlternatives({
				availability: stock({}),
				location: "fsn1",
				planId: "colossus",
			})
		).toEqual([]);
		expect(
			soldOutAlternatives({
				availability: stock({ blaze: ["fsn1"] }),
				location: "fsn1",
				planId: "titan",
			})
		).toEqual([]);
	});
});
