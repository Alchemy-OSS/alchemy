import { describe, expect, test } from "bun:test";

import {
	COST_ASSUMPTIONS,
	EUR_TO_USD_BUFFERED,
	grossMargin,
	MIN_SELLABLE_MARGIN,
	planCosts,
} from "./economics";
import {
	billedVmHours,
	capChurnMargins,
	cappedMonthCostCents,
	minimumCapCents,
	WAKES_PER_DAY_SCENARIOS,
	WORST_ROUND_UP_HOURS,
} from "./economics-churn";
import { PLAN_LIST } from "./plans";

const SELLABLE = PLAN_LIST.filter((plan) => plan.sellable);

describe("margin at the usage cap with VM churn (money review #3)", () => {
	test("without wakes the month is one VM at Hetzner's monthly price", () => {
		for (const plan of SELLABLE) {
			expect(cappedMonthCostCents(plan, COST_ASSUMPTIONS, 0)).toBeCloseTo(
				planCosts(plan, COST_ASSUMPTIONS, 1).monthlyCents,
				6
			);
		}
	});

	test("every wake adds a started hour: more wakes never cost less", () => {
		expect(billedVmHours(0)).toBe(730);
		expect(billedVmHours(24, WORST_ROUND_UP_HOURS)).toBeGreaterThan(
			billedVmHours(24)
		);
		for (const plan of SELLABLE) {
			const costs = WAKES_PER_DAY_SCENARIOS.map((wakes) =>
				cappedMonthCostCents(plan, COST_ASSUMPTIONS, wakes)
			);
			expect([...costs].sort((a, b) => a - b)).toEqual(costs);
			// Four wakes a day already lose Hetzner's monthly cap.
			expect(costs[1]).toBeGreaterThan(costs[0] ?? 0);
		}
	});

	test("the Europe costs are Helsinki's prices, where new servers are placed (pricing v3)", () => {
		// Helsinki (hel1) net EUR per month and hour of `GET /v1/pricing`.
		const helsinki = {
			cpx22: [16.49, 0.0264],
			cpx32: [29.99, 0.0481],
			cpx42: [58.99, 0.0945],
			cpx62: [110.49, 0.1771],
		} as const;
		for (const [type, [monthlyEur, hourlyEur]] of Object.entries(helsinki)) {
			const cost = COST_ASSUMPTIONS.serverTypes[type];
			expect(cost?.monthlyCents).toBeCloseTo(
				monthlyEur * EUR_TO_USD_BUFFERED * 100,
				2
			);
			expect(cost?.hourlyCents).toBeCloseTo(
				hourlyEur * EUR_TO_USD_BUFFERED * 100,
				3
			);
		}
	});

	test("an unknown server type is an error, not a zero cost", () => {
		expect(() =>
			cappedMonthCostCents(
				{ hetznerServerType: "cx99", id: "spark", volumeGb: 1 },
				COST_ASSUMPTIONS,
				4
			)
		).toThrow("cx99");
	});

	test("the minimum cap is the cheapest x.99 price that keeps the gate", () => {
		for (const plan of SELLABLE) {
			const cap = minimumCapCents(plan, COST_ASSUMPTIONS, 12);
			const cost = cappedMonthCostCents(plan, COST_ASSUMPTIONS, 12);
			expect(cap % 100).toBe(99);
			expect(grossMargin(cap, cost)).toBeGreaterThanOrEqual(
				MIN_SELLABLE_MARGIN
			);
			expect(grossMargin(cap - 100, cost)).toBeLessThan(MIN_SELLABLE_MARGIN);
		}
	});
});
