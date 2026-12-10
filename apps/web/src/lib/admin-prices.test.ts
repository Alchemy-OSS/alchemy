/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { getGame } from "@alchemy/shared/games";
import { PLANS } from "@alchemy/shared/plans";
import type { PriceWatchItem } from "@alchemy/shared/price-watch/dto";

import {
	formatItemPrice,
	marginTone,
	priceItemLabel,
	sortPriceItems,
} from "./admin-prices";
import { planOptions } from "./panel/plan-change";

const item = (overrides: Partial<PriceWatchItem>): PriceWatchItem => ({
	costCents: 800,
	field: "priceMonthlyCents",
	id: "spark",
	key: "plan:spark:eu:priceMonthlyCents",
	kind: "plan",
	margin: 0.7,
	paused: false,
	priceCents: 2399,
	sellable: true,
	unit: "plan:spark:eu",
	zone: "eu",
	...overrides,
});

describe("operator price page", () => {
	test("labels an item the way the price is sold, with its zone", () => {
		expect(priceItemLabel(item({}))).toBe("Small plan, per month · Europe");
		expect(
			priceItemLabel(item({ id: "static-ip", kind: "addon", zone: null }))
		).toBe("Static IP + wake-on-connect, per month");
		expect(formatItemPrice(item({}))).toBe("$23.99");
	});

	test("lists paused items first, then the thinnest margins, retired plans last", () => {
		const sorted = sortPriceItems([
			item({ key: "fine", margin: 0.6 }),
			item({ key: "retired", margin: -0.2, sellable: false }),
			item({ key: "thin", margin: 0.12 }),
			item({ key: "paused", margin: 0.3, paused: true }),
		]);
		expect(sorted.map((entry) => entry.key)).toEqual([
			"paused",
			"thin",
			"fine",
			"retired",
		]);
	});

	test("flags margins below the floor and close to it", () => {
		expect(marginTone(0.05)).toBe("danger");
		expect(marginTone(0.12)).toBe("warning");
		expect(marginTone(0.4)).toBe("default");
		// A monthly cap is measured against its own 2% floor after fees.
		expect(marginTone(0.015, 0.02)).toBe("danger");
		expect(marginTone(0.04, 0.02)).not.toBe("danger");
	});
});

describe("plan change with sale pauses", () => {
	test("marks a target paused in the server's zone, never the current plan", () => {
		const pauses = {
			addons: [],
			plans: [
				{ planId: "blaze", zone: "eu" },
				{ planId: "ember", zone: "eu" },
			],
		};
		const game = getGame("minecraft-java");
		if (!game) {
			throw new Error("The game catalog has no minecraft-java");
		}
		const options = planOptions({
			current: PLANS.ember,
			game,
			location: "fsn1",
			plans: [PLANS.ember, PLANS.blaze],
			salePauses: pauses,
		});
		expect(options.map((option) => [option.plan.id, option.paused])).toEqual([
			["ember", false],
			["blaze", true],
		]);
	});
});
