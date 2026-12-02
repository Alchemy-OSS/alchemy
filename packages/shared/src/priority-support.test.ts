import { describe, expect, it } from "bun:test";

import { getCatalogEntry } from "./addon-catalog";
import { addonPrice } from "./addon-prices";
import {
	EnablePrioritySupportInputSchema,
	isPriorityMarked,
	PRIORITY_SUPPORT_ADDON_ID,
	PrioritySupportDtoSchema,
	prioritySupportSubject,
} from "./priority-support";

const NOW = new Date("2026-12-01T12:00:00Z");
const LATER = new Date("2026-12-15T00:00:00Z");
const EARLIER = new Date("2026-11-15T00:00:00Z");

describe("priority support contract", () => {
	it("is the account add-on of the catalog, with a price row", () => {
		const entry = getCatalogEntry(PRIORITY_SUPPORT_ADDON_ID);
		expect(entry?.scope).toBe("account");
		expect(entry?.kind).toBe("switch");
		expect(entry?.payWith).toEqual(["plan", "credits"]);
		expect(addonPrice(PRIORITY_SUPPORT_ADDON_ID)).toBeDefined();
	});

	it("accepts only the two ways of paying", () => {
		expect(
			EnablePrioritySupportInputSchema.safeParse({ payWith: "credits" }).success
		).toBe(true);
		expect(
			EnablePrioritySupportInputSchema.safeParse({ payWith: "card" }).success
		).toBe(false);
		expect(EnablePrioritySupportInputSchema.safeParse({}).success).toBe(false);
	});

	it("answers parse for a never-enabled account", () => {
		expect(
			PrioritySupportDtoSchema.safeParse({
				marked: false,
				offered: false,
				on: false,
				paidUntil: null,
				payWith: null,
			}).success
		).toBe(true);
	});
});

describe("isPriorityMarked", () => {
	it("never marks an account without a record or switched off", () => {
		expect(isPriorityMarked(null, NOW)).toBe(false);
		expect(isPriorityMarked(undefined, NOW)).toBe(false);
		expect(isPriorityMarked({ paidUntil: null, status: "off" }, NOW)).toBe(
			false
		);
	});

	it("marks an account paid with the plan while it is on", () => {
		expect(isPriorityMarked({ paidUntil: null, status: "on" }, NOW)).toBe(true);
	});

	it("marks a credits account only inside the paid period", () => {
		expect(isPriorityMarked({ paidUntil: LATER, status: "on" }, NOW)).toBe(
			true
		);
		expect(isPriorityMarked({ paidUntil: EARLIER, status: "on" }, NOW)).toBe(
			false
		);
		// The period ends exactly now: no longer paid.
		expect(isPriorityMarked({ paidUntil: NOW, status: "on" }, NOW)).toBe(false);
	});

	it("keeps the mark after a stop until the paid month ends", () => {
		expect(isPriorityMarked({ paidUntil: LATER, status: "off" }, NOW)).toBe(
			true
		);
		expect(isPriorityMarked({ paidUntil: LATER, status: "off" }, LATER)).toBe(
			false
		);
	});
});

describe("prioritySupportSubject", () => {
	it("prefixes the subject of a marked account only", () => {
		expect(prioritySupportSubject("Help with server abc", true)).toBe(
			"[Priority] Help with server abc"
		);
		expect(prioritySupportSubject("Help with server abc", false)).toBe(
			"Help with server abc"
		);
	});
});
