import { describe, expect, test } from "bun:test";

import { routes } from "./routes";
import { wakePageText } from "./wake-link";

const wake = (available: boolean) => ({ available, requiresTurnstile: false });

describe("wake link page", () => {
	test("offers the button's effect only while the server may be woken", () => {
		expect(wakePageText({ state: "sleeping", wake: wake(true) })).toContain(
			"Wake it up"
		);
		expect(wakePageText({ state: "sleeping", wake: wake(false) })).toContain(
			"Ask the owner"
		);
	});

	test("says when to join and when to wait", () => {
		expect(wakePageText({ state: "online", wake: wake(false) })).toContain(
			"join now"
		);
		for (const state of ["starting", "waking"] as const) {
			expect(wakePageText({ state, wake: wake(false) })).toContain(
				"updates itself"
			);
		}
	});

	test("the address is /w/<token>", () => {
		expect<string>(routes.wakeLink("abc_DEF-123")).toBe("/w/abc_DEF-123");
	});
});
