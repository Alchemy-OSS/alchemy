import { describe, expect, test } from "bun:test";

import { malformedApiKey } from "../src/services/session";

describe("malformed API keys (#97)", () => {
	const broken = (authorization: string) =>
		malformedApiKey(new Headers({ authorization }));

	test("a key in a form the API does not accept counts as broken", () => {
		expect(broken("Bearer AGC_x")).toBe(true);
		expect(broken("Bearer agc_x y")).toBe(true);
		expect(broken("Bearer agc_x\u00a0y")).toBe(true);
		expect(malformedApiKey(new Headers({ "x-api-key": "AGC_x" }))).toBe(true);
	});

	test("a valid key form, a session token or no header is not broken", () => {
		expect(broken("Bearer agc_abc")).toBe(false);
		expect(malformedApiKey(new Headers({ "x-api-key": "agc_abc" }))).toBe(
			false
		);
		expect(broken("Bearer session-token")).toBe(false);
		expect(malformedApiKey(new Headers())).toBe(false);
	});
});
