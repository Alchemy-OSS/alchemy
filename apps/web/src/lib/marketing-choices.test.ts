/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { SELLABLE_PLAN_LIST } from "@alchemy/shared/plans";

import {
	compareHoursFor,
	compareSizeFor,
	DEFAULT_SIZE,
	DEFAULT_TABLE_SIZE,
	planForSize,
	planSizeSlug,
	readAudience,
	readBilling,
	readCompareHours,
	readCompareMemory,
	readHours,
	readSize,
	readTableSize,
} from "./marketing-choices";
import { POPULAR_PLAN_ID } from "./plans-view";

describe("plan sizes in the address", () => {
	test("every plan on sale has its own slug that leads back to it", () => {
		const slugs = SELLABLE_PLAN_LIST.map(planSizeSlug);
		expect(new Set(slugs).size).toBe(SELLABLE_PLAN_LIST.length);
		for (const plan of SELLABLE_PLAN_LIST) {
			expect(planForSize(planSizeSlug(plan))?.id).toBe(plan.id);
		}
	});

	test("a plan name reads as lower case words joined by hyphens", () => {
		expect(planSizeSlug({ name: "Large" })).toBe("large");
		expect(planSizeSlug({ name: "Extra Large" })).toBe("extra-large");
	});

	test("a shared /pricing?size=large opens on the Large plan", () => {
		expect(planForSize(readSize("large"))?.name).toBe("Large");
		expect(planForSize(readSize("extra-large"))?.name).toBe("Extra Large");
	});

	test("the estimator starts on the popular plan, the phone table on the first", () => {
		expect(planForSize(DEFAULT_SIZE)?.id).toBe(POPULAR_PLAN_ID);
		expect(planForSize(DEFAULT_TABLE_SIZE)?.id).toBe(SELLABLE_PLAN_LIST[0]?.id);
	});

	test("a missing or unknown size reads as the default", () => {
		for (const raw of [null, "", "huge", "Large", "blaze", "large "]) {
			expect(readSize(raw)).toBe(DEFAULT_SIZE);
			expect(readTableSize(raw)).toBe(DEFAULT_TABLE_SIZE);
		}
	});
});

describe("hours a day in the address", () => {
	test("whole hours from 0 to 24 are kept", () => {
		expect(readHours("0")).toBe("0");
		expect(readHours("8")).toBe("8");
		expect(readHours("24")).toBe("24");
	});

	test("anything else reads as 3 hours", () => {
		for (const raw of [null, "", "25", "-1", "2.5", "08", "eight"]) {
			expect(readHours(raw)).toBe("3");
		}
	});
});

describe("billing in the address", () => {
	test("usage is kept, anything else is monthly", () => {
		expect(readBilling("usage")).toBe("usage");
		expect(readBilling("hourly")).toBe("monthly");
		expect(readBilling(null)).toBe("monthly");
	});
});

describe("host comparison in the address", () => {
	test("memory reads 4gb or 8gb, else the smallest size", () => {
		expect(compareSizeFor(readCompareMemory("8gb"))).toBe(8192);
		expect(compareSizeFor(readCompareMemory("4gb"))).toBe(4096);
		expect(compareSizeFor(readCompareMemory("16gb"))).toBe(4096);
		expect(compareSizeFor(readCompareMemory(null))).toBe(4096);
	});

	test("hours read one of the offered choices, else 3", () => {
		expect(compareHoursFor(readCompareHours("24"))).toBe(24);
		expect(compareHoursFor(readCompareHours("1"))).toBe(1);
		expect(compareHoursFor(readCompareHours("5"))).toBe(3);
		expect(compareHoursFor(readCompareHours(null))).toBe(3);
	});
});

describe("home hero audience in the address", () => {
	test("agents is kept, anything else is humans", () => {
		expect(readAudience("agents")).toBe("agents");
		expect(readAudience("robots")).toBe("humans");
		expect(readAudience(null)).toBe("humans");
	});
});
