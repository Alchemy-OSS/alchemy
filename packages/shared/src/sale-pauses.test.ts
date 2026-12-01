import { afterEach, describe, expect, it } from "bun:test";

import {
	currentSalePauses,
	installSalePauses,
	isAddonPaused,
	isPlanPaused,
	isPlanPausedAnywhere,
	NO_SALE_PAUSES,
	salePausesFromUnits,
} from "./sale-pauses";

afterEach(() => {
	installSalePauses(NO_SALE_PAUSES);
});

describe("salePausesFromUnits", () => {
	it("turns price watch units into plan-per-zone and add-on pauses", () => {
		const pauses = salePausesFromUnits([
			"plan:spark:eu",
			"addon:static-ip",
			"plan:blaze:sin",
		]);
		expect(pauses).toEqual({
			addons: ["static-ip"],
			plans: [
				{ planId: "spark", zone: "eu" },
				{ planId: "blaze", zone: "sin" },
			],
		});
	});

	it("ignores units it cannot read", () => {
		expect(salePausesFromUnits(["plan:spark", "other:x", ""])).toEqual({
			addons: [],
			plans: [],
		});
	});
});

describe("pause lookups", () => {
	const pauses = salePausesFromUnits(["plan:spark:eu", "addon:static-ip"]);

	it("pauses a plan only in its own price zone", () => {
		expect(isPlanPaused(pauses, "spark", "nbg1")).toBe(true);
		expect(isPlanPaused(pauses, "spark", "sin")).toBe(false);
		expect(isPlanPaused(pauses, "ember", "nbg1")).toBe(false);
		expect(isPlanPausedAnywhere(pauses, "spark")).toBe(true);
		expect(isPlanPausedAnywhere(pauses, "ember")).toBe(false);
	});

	it("pauses an add-on everywhere", () => {
		expect(isAddonPaused(pauses, "static-ip")).toBe(true);
		expect(isAddonPaused(NO_SALE_PAUSES, "static-ip")).toBe(false);
	});
});

describe("installSalePauses", () => {
	it("makes the installed list the one purchase paths read", () => {
		installSalePauses(salePausesFromUnits(["plan:spark:eu"]));
		expect(isPlanPaused(currentSalePauses(), "spark", "fsn1")).toBe(true);
	});

	it("refuses a malformed list and keeps the installed one", () => {
		expect(() => installSalePauses({ addons: "static-ip" } as never)).toThrow();
		expect(currentSalePauses()).toEqual(NO_SALE_PAUSES);
	});
});
