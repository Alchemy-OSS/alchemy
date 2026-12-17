/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	homeFaq,
	homeHeroLine,
	homeSleepPillar,
	pricingIntro,
	pricingTeaser,
	staticIpPriceText,
} from "./billing-copy";
import { showsHourly } from "./plans-view";

/** Words that promise paying by the hour. */
const HOURLY =
	/by the hour|per hour|started hour|running hour|hours you play|hours people play|usage billing|sleeping rate|\/h\b/i;

/** Every billing word of the home and pricing pages, in one mode. */
const PER_MONTH_END = /\/mo$/;

function allCopy(hourly: boolean): string[] {
	const sleep = homeSleepPillar(hourly);
	return [
		homeHeroLine(hourly),
		sleep.title,
		sleep.billingLabel,
		pricingIntro(hourly),
		pricingTeaser(hourly),
		staticIpPriceText(hourly),
		...homeFaq({ hourly, staticIp: true }).map(
			(entry) => `${entry.question} ${entry.answer}`
		),
	];
}

describe("showsHourly", () => {
	test("monthly plans only (subscription) hide every hourly price", () => {
		expect(showsHourly("subscription")).toBe(false);
	});

	test("hourly and free platforms keep the hourly content", () => {
		expect(showsHourly("usage")).toBe(true);
		expect(showsHourly("free")).toBe(true);
		// No catalog yet: the pages stay as before.
		expect(showsHourly(null)).toBe(true);
		expect(showsHourly(undefined)).toBe(true);
	});
});

describe("billing words", () => {
	test("monthly plans only: nothing promises paying by the hour", () => {
		for (const text of allCopy(false)) {
			expect(text).not.toMatch(HOURLY);
		}
		expect(pricingIntro(false)).toContain("monthly");
		expect(staticIpPriceText(false)).toMatch(PER_MONTH_END);
	});

	test("usage billing keeps the hourly words", () => {
		expect(homeHeroLine(true)).toContain("only pay for the hours you play");
		expect(homeSleepPillar(true).title).toBe("Pay for the hours people play");
		expect(pricingIntro(true)).toContain("by the running hour");
		expect(pricingTeaser(true)).toContain("by the running hour");
		expect(staticIpPriceText(true)).toContain("/h on usage billing");
		const questions = homeFaq({ hourly: true, staticIp: false }).map(
			(entry) => entry.question
		);
		expect(questions).toContain("How is usage billing rounded?");
	});

	test("the add-on question is asked only where the add-on is sold", () => {
		const asks = (staticIp: boolean) =>
			homeFaq({ hourly: false, staticIp }).some((entry) =>
				entry.question.includes("Static IP")
			);
		expect(asks(true)).toBe(true);
		expect(asks(false)).toBe(false);
	});

	test("no em dashes in the copy", () => {
		for (const text of [...allCopy(false), ...allCopy(true)]) {
			expect(text).not.toContain("\u2014");
		}
	});
});
