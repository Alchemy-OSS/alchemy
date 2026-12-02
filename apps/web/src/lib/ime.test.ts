/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { isImeComposing } from "./ime";

describe("isImeComposing", () => {
	test("plain Enter is not composing", () => {
		expect(isImeComposing({ isComposing: false, keyCode: 13 })).toBe(false);
	});

	test("isComposing marks an input method key", () => {
		expect(isImeComposing({ isComposing: true, keyCode: 13 })).toBe(true);
	});

	test("Safari's confirming Enter reports keyCode 229", () => {
		expect(isImeComposing({ isComposing: false, keyCode: 229 })).toBe(true);
	});

	test("reads a React event's native event", () => {
		expect(
			isImeComposing({ nativeEvent: { isComposing: false, keyCode: 229 } })
		).toBe(true);
	});
});
