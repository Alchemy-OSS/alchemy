/// <reference types="bun" />
import { describe, expect, it } from "bun:test";

import { themeIsDark } from "./stored-theme";

describe("themeIsDark", () => {
	it("keeps the picked theme whatever the device uses", () => {
		expect(themeIsDark("light", true)).toBe(false);
		expect(themeIsDark("dark", false)).toBe(true);
	});

	it("follows the device on system and when nothing is stored", () => {
		for (const stored of ["system", null]) {
			expect(themeIsDark(stored, true)).toBe(true);
			expect(themeIsDark(stored, false)).toBe(false);
		}
	});
});
