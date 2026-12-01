/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	countryCodeFromEmoji,
	countryFlagDataUrl,
	countryFlagSvg,
} from "./flags";
import { LOCATION_LIST } from "./plans";

describe("country flags", () => {
	test("reads the country code of an emoji flag", () => {
		expect(countryCodeFromEmoji("🇫🇮")).toBe("FI");
		expect(countryCodeFromEmoji("🇺🇸")).toBe("US");
		expect(countryCodeFromEmoji("FI")).toBeNull();
		expect(countryCodeFromEmoji("")).toBeNull();
	});

	test("every region has a drawn flag", () => {
		for (const location of LOCATION_LIST) {
			const code = countryCodeFromEmoji(location.flag);
			expect(code).not.toBeNull();
			expect(countryFlagSvg(code ?? "")).toStartWith("<svg");
		}
	});

	test("an unknown country has no flag", () => {
		expect(countryFlagSvg("ZZ")).toBeNull();
		expect(countryFlagDataUrl("ZZ")).toBeNull();
	});

	test("the data URL is an encoded SVG", () => {
		expect(countryFlagDataUrl("de")).toStartWith("data:image/svg+xml,%3Csvg");
	});
});
