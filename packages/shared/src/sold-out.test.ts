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
	});

	test("same plan in the nearest open region with stock, then the next plan up here, each priced there", () => {
		const alternatives = soldOutAlternatives({
			availability: stock({
				blaze: ["fsn1"],
				ember: ["sin", "hel1"],
			}),
			location: "fsn1",
			planId: "ember",
		});
		expect(alternatives).toEqual([
			{
				kind: "same_plan_elsewhere",
				location: "hel1",
				planId: "ember",
				priceHourlyCents: planPricesIn(PLANS.ember, "hel1").priceHourlyCents,
				priceMonthlyCents: planPricesIn(PLANS.ember, "hel1").priceMonthlyCents,
			},
			{
				kind: "next_plan_here",
				location: "fsn1",
				planId: "blaze",
				priceHourlyCents: planPricesIn(PLANS.blaze, "fsn1").priceHourlyCents,
				priceMonthlyCents: planPricesIn(PLANS.blaze, "fsn1").priceMonthlyCents,
			},
		]);
	});

	test("a closed region is never offered, even when it has stock", () => {
		expect(
			soldOutAlternatives({
				availability: stock({ ember: ["sin", "ash", "hil"] }),
				location: "nbg1",
				planId: "ember",
			})
		).toEqual([]);
		// Asked about a closed region itself: nothing bigger is sold there.
		expect(
			soldOutAlternatives({
				availability: stock({ blaze: ["sin"], ember: ["nbg1"] }),
				location: "sin",
				planId: "ember",
			})
		).toEqual([
			expect.objectContaining({
				kind: "same_plan_elsewhere",
				location: "nbg1",
			}),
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
				blaze: ["fsn1"],
				colossus: ["fsn1"],
				ember: ["nbg1"],
			}),
			location: "fsn1",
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
					availability: stock({ ember: ["nbg1"] }),
					location: "fsn1",
					planId: "ember",
				})
			).toEqual([]);
		} finally {
			installSalePauses(NO_SALE_PAUSES);
		}
	});

	test("skips sold-out bigger plans and plans outside the offered list", () => {
		const colossusUp = soldOutAlternatives({
			availability: stock({ colossus: ["nbg1"] }),
			location: "nbg1",
			planId: "spark",
		});
		expect(colossusUp).toEqual([
			expect.objectContaining({ kind: "next_plan_here", planId: "colossus" }),
		]);
		const limited = soldOutAlternatives({
			availability: stock({ colossus: ["nbg1"] }),
			location: "nbg1",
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
