import { describe, expect, test } from "bun:test";

import {
	billableMinutes,
	cappedFromEnd,
	daysInMonth,
	monthlyCapCents,
	nextMonthStart,
	touchedDays,
	withDayPrice,
} from "./usage-cap";

describe("usage cap: the month (money review #3)", () => {
	test("the billing month is the UTC calendar month", () => {
		expect(daysInMonth(new Date("2026-02-10T00:00:00Z"))).toBe(28);
		expect(daysInMonth(new Date("2028-02-29T23:59:00Z"))).toBe(29);
		expect(daysInMonth(new Date("2026-12-31T23:59:00Z"))).toBe(31);
		expect(nextMonthStart(new Date("2026-12-31T23:59:00Z"))).toEqual(
			new Date("2027-01-01T00:00:00Z")
		);
	});

	test("an advance touches every UTC day it covers, never the next month", () => {
		const from = new Date("2026-12-01T23:58:00Z");
		expect(touchedDays(from, 2)).toEqual(["1"]);
		expect(touchedDays(from, 3)).toEqual(["1", "2"]);
		expect(touchedDays(new Date("2026-12-31T23:55:00Z"), 5)).toEqual(["31"]);
	});
});

describe("usage cap: the cap rule after plan changes (money review #3)", () => {
	const days = 30;

	test("without a plan change the cap is the plan's monthly price", () => {
		expect(
			monthlyCapCents({ currentPriceCents: 2999, dayPrices: {}, days })
		).toBe(2999);
		const everyDay = withDayPrice(
			{},
			Array.from({ length: days }, (_, index) => String(index + 1)),
			2999
		);
		expect(
			monthlyCapCents({ currentPriceCents: 2999, dayPrices: everyDay, days })
		).toBeCloseTo(2999, 9);
	});

	test("an upgrade on day 11 prorates both plans by days", () => {
		const firstTen = Array.from({ length: 10 }, (_, index) =>
			String(index + 1)
		);
		let prices = withDayPrice({}, firstTen, 3000);
		// The day of the change counts at the higher plan.
		prices = withDayPrice(prices, ["11"], 6000);
		const cap = monthlyCapCents({
			currentPriceCents: 6000,
			dayPrices: prices,
			days,
		});
		expect(cap).toBeCloseTo((10 * 3000 + 20 * 6000) / 30, 9);
	});

	test("a downgrade keeps the higher plan for the days it was held", () => {
		const firstFifteen = Array.from({ length: 15 }, (_, index) =>
			String(index + 1)
		);
		let prices = withDayPrice({}, firstFifteen, 6000);
		prices = withDayPrice(prices, ["15"], 3000);
		expect(prices["15"]).toBe(6000);
		const cap = monthlyCapCents({
			currentPriceCents: 3000,
			dayPrices: prices,
			days,
		});
		expect(cap).toBeCloseTo((15 * 6000 + 15 * 3000) / 30, 9);
	});
});

describe("usage cap: billable minutes (money review #3)", () => {
	test("bills everything while the cap is far away", () => {
		expect(
			billableMinutes({
				billedCents: 100,
				capCents: 2999,
				hourlyCents: 5.5,
				minutes: 5,
			})
		).toBe(5);
	});

	test("bills only the whole minutes that fit under the cap", () => {
		// 1 cent left at 6 c/h = 0.1 c/min: 10 minutes fit.
		expect(
			billableMinutes({
				billedCents: 2998,
				capCents: 2999,
				hourlyCents: 6,
				minutes: 60,
			})
		).toBe(10);
		// 0.05 cents left: not even one minute.
		expect(
			billableMinutes({
				billedCents: 2998.95,
				capCents: 2999,
				hourlyCents: 6,
				minutes: 60,
			})
		).toBe(0);
	});

	test("bills nothing once the cap is reached or passed", () => {
		expect(
			billableMinutes({
				billedCents: 2999,
				capCents: 2999,
				hourlyCents: 5.5,
				minutes: 5,
			})
		).toBe(0);
		expect(
			billableMinutes({
				billedCents: 3500,
				capCents: 2999,
				hourlyCents: 5.5,
				minutes: 5,
			})
		).toBe(0);
	});

	test("a free state is never capped", () => {
		expect(
			billableMinutes({
				billedCents: 3500,
				capCents: 2999,
				hourlyCents: 0,
				minutes: 5,
			})
		).toBe(5);
	});

	test("a missing cap or price bills nothing (fails closed)", () => {
		for (const input of [
			{ capCents: Number.NaN, hourlyCents: 5.5 },
			{ capCents: 2999, hourlyCents: Number.NaN },
			{ capCents: Number.POSITIVE_INFINITY, hourlyCents: 5.5 },
			{ billedCents: Number.NaN, capCents: 2999, hourlyCents: 1 },
		]) {
			const billable = billableMinutes({
				billedCents: 0,
				minutes: 5,
				...input,
			});
			expect(billable).toBe(0);
		}
	});

	test("the capped minutes are the last ones of an advance", () => {
		expect(cappedFromEnd([10, 60, 20], 30)).toEqual([0, 10, 20]);
		expect(cappedFromEnd([10, 60], 0)).toEqual([0, 0]);
		expect(cappedFromEnd([10, 60], 100)).toEqual([10, 60]);
	});
});
