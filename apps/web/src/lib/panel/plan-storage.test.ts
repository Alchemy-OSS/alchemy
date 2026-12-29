import { describe, expect, test } from "bun:test";
import type {
	PlanStorageDto,
	PlanStorageQuote,
} from "@alchemy/shared/plan-storage";
import { formatCents } from "@alchemy/shared/plans";

import {
	canRetryResize,
	canReview,
	PLAN_STORAGE_RELEASED,
	showPlanStorage,
	startGb,
	stepDown,
	stepUp,
	storageChangeText,
	storageConfirmLabel,
	storageDueText,
	storageNotice,
	storageSummary,
} from "./plan-storage";

/** Prices here are invented: extra storage has none yet. */
function dto(overrides: Partial<PlanStorageDto> = {}): PlanStorageDto {
	return {
		available: true,
		diskGb: 0,
		gb: 0,
		includedGb: 40,
		maxGb: 500,
		minGb: 0,
		monthlyCents: 0,
		monthlyCentsPerGb: 10,
		offered: true,
		payment: "none",
		pendingCheckout: false,
		periodEnd: null,
		resize: "done",
		stepGb: 10,
		unavailableReason: null,
		...overrides,
	};
}

function quote(overrides: Partial<PlanStorageQuote> = {}): PlanStorageQuote {
	return {
		afterGb: 30,
		beforeGb: 10,
		dueNowCents: 100,
		kind: "charge_now",
		monthlyCents: 300,
		periodEnd: "2026-12-26T12:00:00.000Z",
		restarts: true,
		...overrides,
	};
}

const HELD = { diskGb: 20, gb: 20, minGb: 20, payment: "paid" } as const;

describe("extra storage card", () => {
	test("is hidden while extra storage is off sale", () => {
		expect(PLAN_STORAGE_RELEASED).toBe(false);
	});

	test("shows where it is sold, or where the server has some", () => {
		expect(showPlanStorage(dto())).toBe(true);
		expect(showPlanStorage(dto({ offered: false }))).toBe(false);
		expect(showPlanStorage(dto({ offered: false, ...HELD }))).toBe(true);
		expect(showPlanStorage(dto({ diskGb: 20, offered: false }))).toBe(true);
	});

	test("steps in whole steps, never under the disk or over the limit", () => {
		expect(stepUp(dto(), 0)).toBe(10);
		expect(stepUp(dto(), 15)).toBe(20);
		expect(stepUp(dto(), 500)).toBe(500);
		expect(stepDown(dto(), 20)).toBe(10);
		expect(stepDown(dto(), 0)).toBe(0);
		expect(stepDown(dto(HELD), 30)).toBe(20);
		expect(stepDown(dto(HELD), 20)).toBe(20);
	});

	test("starts at what is paid, or at what has to be paid again", () => {
		expect(startGb(dto(HELD))).toBe(20);
		const owed = dto({ ...HELD, gb: 0, payment: "due" });
		expect(startGb(owed)).toBe(20);
		expect(canReview(owed, 20)).toBe(true);
		expect(canReview(dto(HELD), 20)).toBe(false);
		expect(canReview(dto({ available: false }), 10)).toBe(false);
	});

	test("says what the owner should know", () => {
		expect(storageNotice(dto())).toBeNull();
		expect(storageNotice(dto({ ...HELD, payment: "due" }))).toContain(
			"Your files are kept"
		);
		expect(storageNotice(dto({ pendingCheckout: true }))).toContain("unpaid");
		const waiting = dto({ ...HELD, diskGb: 10, resize: "waiting" });
		expect(storageNotice(waiting)).toContain("10 GB are paid");
		expect(canRetryResize(waiting)).toBe(true);
		expect(canRetryResize(dto(HELD))).toBe(false);
	});

	test("names a price only when there is one", () => {
		expect(storageSummary(dto())).toBe(
			`${formatCents(10)} per GB a month, 40 GB included in the plan`
		);
		expect(storageSummary(dto({ monthlyCentsPerGb: null }))).toBe(
			"40 GB included in the plan"
		);
	});

	test("states the charge before the owner confirms it", () => {
		expect(storageDueText(quote(), "UTC")).toBe(
			`${formatCents(100)} charged now, pro rata until Dec 26, 2026`
		);
		expect(storageDueText(quote({ kind: "checkout" }), "UTC")).toContain(
			"at checkout"
		);
		const free = quote({ dueNowCents: 0, kind: "none" });
		expect(storageDueText(free, "UTC")).toBe("Nothing is charged");
		expect(storageChangeText(quote())).toBe(
			`10 GB to 30 GB of extra storage, then ${formatCents(300)} a month.`
		);
		expect(storageConfirmLabel(quote())).toBe(`Pay ${formatCents(100)}`);
		expect(storageConfirmLabel(quote({ kind: "checkout" }))).toBe(
			"Continue to checkout"
		);
		expect(storageConfirmLabel(free)).toBe("Confirm");
	});
});
