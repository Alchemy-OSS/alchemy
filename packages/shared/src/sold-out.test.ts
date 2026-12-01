import { describe, expect, test } from "bun:test";

import {
	type LocationId,
	PLANS,
	planPricesIn,
	SELLABLE_PLAN_LIST,
} from "./plans";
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
		expect(nearestLocations("ash")).toEqual([
			"hil",
			"nbg1",
			"fsn1",
			"hel1",
			"sin",
		]);
		expect(nearestLocations("sin")[0]).toBe("hel1");
	});

	test("same plan in the nearest region with stock, then the next plan up here, each priced there", () => {
		const alternatives = soldOutAlternatives({
			availability: stock({
				blaze: ["sin"],
				ember: ["hil", "sin", "hel1"],
			}),
			location: "sin",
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
				location: "sin",
				planId: "blaze",
				priceHourlyCents: planPricesIn(PLANS.blaze, "sin").priceHourlyCents,
				priceMonthlyCents: planPricesIn(PLANS.blaze, "sin").priceMonthlyCents,
			},
		]);
	});

	test("a same-zone region wins over a nearer region of another zone", () => {
		const [first] = soldOutAlternatives({
			availability: stock({ spark: ["nbg1", "hil"] }),
			location: "ash",
			planId: "spark",
		});
		expect(first).toMatchObject({ location: "hil", planId: "spark" });
		expect(first?.priceMonthlyCents).toBe(
			planPricesIn(PLANS.spark, "hil").priceMonthlyCents
		);
	});

	test("skips sold-out bigger plans and plans outside the offered list", () => {
		const blazeUp = soldOutAlternatives({
			availability: stock({ colossus: ["nbg1"] }),
			location: "nbg1",
			planId: "spark",
		});
		expect(blazeUp).toEqual([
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
