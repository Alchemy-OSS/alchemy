import { describe, expect, test } from "bun:test";

import {
	axisTopCents,
	breakEvenHoursPerDay,
	usageEstimate,
} from "./price-estimate";

const MONTH = 730;
const MINIMUM = 300;
const plan = { asleepHourlyCents: 1, hourlyCents: 5, monthlyCents: 3000 };

describe("usageEstimate", () => {
	test("splits the month into online and asleep hours", () => {
		const estimate = usageEstimate(plan, 6, MONTH, MINIMUM);
		expect(estimate.onlineHours).toBeCloseTo(182.5);
		expect(estimate.asleepHours).toBeCloseTo(547.5);
		expect(estimate.totalCents).toBeCloseTo(182.5 * 5 + 547.5 * 1);
	});

	test("a server that never runs pays for the asleep hours", () => {
		expect(usageEstimate(plan, 0, MONTH, MINIMUM).totalCents).toBe(730);
	});

	test("never comes to less than the minimum", () => {
		const cheap = { ...plan, asleepHourlyCents: 0.1 };
		expect(usageEstimate(cheap, 0, MONTH, MINIMUM).totalCents).toBe(MINIMUM);
	});

	test("keeps the hours inside one day", () => {
		expect(usageEstimate(plan, 40, MONTH, MINIMUM).onlineHours).toBe(MONTH);
		expect(usageEstimate(plan, -3, MONTH, MINIMUM).onlineHours).toBe(0);
	});
});

describe("breakEvenHoursPerDay", () => {
	test("finds where usage meets the monthly price", () => {
		const result = breakEvenHoursPerDay(plan, MONTH, MINIMUM);
		expect(result.hours).not.toBeNull();
		const hours = result.hours ?? 0;
		expect(usageEstimate(plan, hours, MONTH, MINIMUM).totalCents).toBeCloseTo(
			plan.monthlyCents
		);
	});

	test("usage is cheaper all day when it never reaches the monthly price", () => {
		const result = breakEvenHoursPerDay(
			{ ...plan, monthlyCents: 9000 },
			MONTH,
			MINIMUM
		);
		expect(result).toEqual({ cheaper: "usage", hours: null });
	});

	test("monthly is cheaper when even a sleeping month costs more", () => {
		const result = breakEvenHoursPerDay(
			{ ...plan, monthlyCents: 500 },
			MONTH,
			MINIMUM
		);
		expect(result).toEqual({ cheaper: "monthly", hours: null });
	});
});

describe("axisTopCents", () => {
	test("rounds up to a round sum", () => {
		expect(axisTopCents(1387)).toBe(2000);
		expect(axisTopCents(4015)).toBe(6000);
		expect(axisTopCents(7300)).toBe(8000);
		expect(axisTopCents(18_250)).toBe(20_000);
		expect(axisTopCents(29_930)).toBe(30_000);
	});

	test("is never zero", () => {
		expect(axisTopCents(0)).toBe(1000);
	});
});
