import { describe, expect, test } from "bun:test";

import { turnstileProblem } from "../src/services/turnstile";

describe("half a robot check is named at boot (#169)", () => {
	test("both keys or none: nothing to say", () => {
		for (const key of [null, "key"]) {
			expect(turnstileProblem({ secretKey: key, siteKey: key })).toBeNull();
		}
	});

	test("one key: names the missing one", () => {
		expect(turnstileProblem({ secretKey: "key", siteKey: null })).toContain(
			"without TURNSTILE_SITE_KEY"
		);
		expect(turnstileProblem({ secretKey: null, siteKey: "key" })).toContain(
			"without TURNSTILE_SECRET_KEY"
		);
	});
});
