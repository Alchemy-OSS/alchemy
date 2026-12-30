/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { onPageRestored } from "./use-page-restored";

function show(target: EventTarget, persisted: boolean) {
	target.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
}

describe("a page that Back shows again as it was left (#271)", () => {
	test("calls back each time it is restored, not on a normal load", () => {
		const page = new EventTarget();
		let restored = 0;
		onPageRestored(() => {
			restored += 1;
		}, page);

		show(page, false);
		expect(restored).toBe(0);
		show(page, true);
		show(page, true);
		expect(restored).toBe(2);
	});

	test("stops after the cleanup", () => {
		const page = new EventTarget();
		let restored = 0;
		const stop = onPageRestored(() => {
			restored += 1;
		}, page);

		stop();
		show(page, true);
		expect(restored).toBe(0);
	});
});
