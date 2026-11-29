/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { MOBILE_BAR_HEIGHT_VAR } from "./mobile-bar";
import {
	TOAST_MOBILE_OFFSET,
	TOAST_OFFSET,
	TOAST_OFFSET_VAR,
} from "./toast-offset";

describe("toast offsets", () => {
	test("both breakpoints read the page-provided bottom offset", () => {
		expect(TOAST_OFFSET.bottom).toContain("var(--toast-offset-bottom, 24px)");
		expect(TOAST_MOBILE_OFFSET.bottom).toContain(
			"var(--toast-offset-bottom, 16px)"
		);
	});

	test("both breakpoints add the height of the phone's bottom bar", () => {
		expect(TOAST_OFFSET.bottom).toBe(
			"calc(var(--toast-offset-bottom, 24px) + var(--mobile-bar-height, 0px))"
		);
		expect(TOAST_MOBILE_OFFSET.bottom).toBe(
			"calc(var(--toast-offset-bottom, 16px) + var(--mobile-bar-height, 0px))"
		);
	});

	test("without a bar the offset is the page's own, as before", () => {
		// The bar's height falls back to 0px wherever the variable is unset
		// (from md up), so desktop toasts do not move.
		for (const offset of [TOAST_OFFSET.bottom, TOAST_MOBILE_OFFSET.bottom]) {
			expect(offset).toContain(`var(${MOBILE_BAR_HEIGHT_VAR}, 0px)`);
			expect(offset).toContain(`var(${TOAST_OFFSET_VAR}, `);
		}
	});
});
