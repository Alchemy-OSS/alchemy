import { describe, expect, test } from "bun:test";

import { ADDON_PRICES, planStorageCentsPerGb } from "./addon-prices";
import {
	MAX_PLAN_STORAGE_GB,
	type PlanStorageCheck,
	planStorageDiskGb,
	planStorageOwed,
	planStorageRefusal,
	planStorageWaiting,
	quotePlanStorage,
} from "./plan-storage";
import { isReleased } from "./release";

const NOW = new Date("2026-12-11T12:00:00.000Z");
/** Half of the month between 26 Nov and 26 Dec is still to run. */
const PERIOD_END = new Date("2026-12-26T12:00:00.000Z");
/** A made-up price for the arithmetic only: no price is agreed. */
const CENTS = 7;

const check = (over: Partial<PlanStorageCheck> = {}): PlanStorageCheck => ({
	centsPerGb: CENTS,
	current: { diskGb: 0, gb: 0, lapsedAt: null },
	growable: true,
	isExtraServer: false,
	monthlyPlan: true,
	offered: true,
	planSold: true,
	subscribed: false,
	targetGb: 20,
	...over,
});
const code = (over: Partial<PlanStorageCheck>) =>
	planStorageRefusal(check(over))?.code ?? null;

describe("extra storage on a monthly plan is off sale", () => {
	test("it has no price, and the usage add-on's price is not used for it", () => {
		expect(planStorageCentsPerGb()).toBeNull();
		expect(ADDON_PRICES["extra-storage"].monthlyCents).toBe(10);
		expect(planStorageCentsPerGb({ monthlyCents: 7, unit: "gb" })).toBe(7);
	});

	test("it is not released", () => {
		expect(isReleased("plan-storage")).toBe(false);
	});

	test("nothing can be bought without a price, or at a price of zero", () => {
		expect(code({ centsPerGb: null })).toBe("plan_storage_not_offered");
		expect(code({ centsPerGb: 0 })).toBe("plan_storage_not_offered");
		expect(code({ offered: false })).toBe("plan_storage_not_offered");
	});
});

describe("planStorageRefusal", () => {
	test("allows steps of 10 GB up to the limit", () => {
		expect(code({})).toBeNull();
		expect(code({ targetGb: MAX_PLAN_STORAGE_GB })).toBeNull();
		expect(code({ targetGb: MAX_PLAN_STORAGE_GB + 10 })).toBe(
			"plan_storage_limit"
		);
		expect(code({ targetGb: 15 })).toBe("plan_storage_step");
		expect(code({ targetGb: -10 })).toBe("plan_storage_step");
	});

	test("refuses servers that cannot pay for it or cannot grow", () => {
		expect(code({ monthlyPlan: false })).toBe(
			"plan_storage_needs_monthly_plan"
		);
		expect(code({ isExtraServer: true })).toBe("plan_storage_extra_server");
		expect(code({ growable: false })).toBe("plan_storage_unsupported");
		expect(code({ planSold: false })).toBe("plan_storage_retired_plan");
	});

	test("never shrinks: not below what is paid nor below the disk", () => {
		const paid = { diskGb: 30, gb: 30, lapsedAt: null };
		expect(code({ current: paid, targetGb: 20 })).toBe(
			"plan_storage_no_shrink"
		);
		expect(code({ current: paid, targetGb: 0 })).toBe("plan_storage_no_shrink");
		expect(code({ current: paid, targetGb: 30 })).toBeNull();
	});

	test("an ended subscription is paid again for at least the disk", () => {
		const ended = { diskGb: 35, gb: 0, lapsedAt: NOW };
		expect(code({ current: ended, targetGb: 20 })).toBe(
			"plan_storage_no_shrink"
		);
		// Exactly the disk: whatever the step or the plan's sale says.
		expect(code({ current: ended, planSold: false, targetGb: 35 })).toBeNull();
		expect(code({ current: ended, targetGb: 40 })).toBeNull();
	});

	test("a failed payment is settled first", () => {
		expect(
			code({
				current: { diskGb: 30, gb: 30, lapsedAt: NOW },
				subscribed: true,
				targetGb: 40,
			})
		).toBe("plan_storage_unpaid");
	});
});

describe("what a record means", () => {
	test("nothing recorded: no disk, nothing owed, nothing waiting", () => {
		for (const stored of [null, undefined, {}]) {
			expect(planStorageDiskGb(stored)).toBe(0);
			expect(planStorageOwed(stored)).toBe(false);
			expect(planStorageWaiting(stored)).toBe(false);
		}
	});

	test("paid GB wait for the next start, then are on the disk", () => {
		const waiting = { diskGb: 10, gb: 30, lapsedAt: null };
		expect(planStorageDiskGb(waiting)).toBe(30);
		expect(planStorageWaiting(waiting)).toBe(true);
		expect(planStorageOwed(waiting)).toBe(false);
		expect(planStorageWaiting({ ...waiting, diskGb: 30 })).toBe(false);
	});

	test("less paid than the disk has is owed, and the disk keeps its size", () => {
		const reduced = { diskGb: 30, gb: 10, lapsedAt: null };
		expect(planStorageOwed(reduced)).toBe(true);
		expect(planStorageDiskGb(reduced)).toBe(30);
		const failed = { diskGb: 30, gb: 50, lapsedAt: NOW };
		expect(planStorageOwed(failed)).toBe(true);
		// GB that were never put on the disk are not given for free.
		expect(planStorageDiskGb(failed)).toBe(30);
		expect(planStorageOwed({ diskGb: 0, gb: 0, lapsedAt: NOW })).toBe(false);
	});
});

describe("quotePlanStorage", () => {
	const quote = (over: Partial<Parameters<typeof quotePlanStorage>[0]>) =>
		quotePlanStorage({
			centsPerGb: CENTS,
			currentGb: 0,
			now: NOW,
			periodEnd: null,
			restarts: true,
			targetGb: 20,
			...over,
		});

	test("the first GB are a checkout for a full month", () => {
		expect(quote({})).toEqual({
			afterGb: 20,
			beforeGb: 0,
			dueNowCents: 140,
			kind: "checkout",
			monthlyCents: 140,
			periodEnd: null,
			restarts: true,
		});
	});

	test("more GB are charged at once for the rest of the period", () => {
		const more = quote({ currentGb: 20, periodEnd: PERIOD_END, targetGb: 40 });
		expect(more.kind).toBe("charge_now");
		expect(more.dueNowCents).toBe(70);
		expect(more.monthlyCents).toBe(280);
		expect(more.periodEnd).toBe(PERIOD_END.toISOString());
	});

	test("the same GB cost nothing", () => {
		const same = quote({ currentGb: 20, periodEnd: PERIOD_END });
		expect(same.kind).toBe("none");
		expect(same.dueNowCents).toBe(0);
	});
});
