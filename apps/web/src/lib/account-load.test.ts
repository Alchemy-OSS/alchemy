/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { accountLoad } from "./account-load";
import { ApiRequestError } from "./api-request";

const missing = new ApiRequestError(404, "not_found", "Not found");
const broken = new ApiRequestError(500, "internal", "Server error");

describe("what an account page shows (#220, #223)", () => {
	test("keeps the data when a later read failed", () => {
		for (const error of [null, broken, missing]) {
			expect(accountLoad({ data: { pages: [] }, error })).toBe("ready");
		}
	});

	test("only a 404 says that the server does not have it", () => {
		expect(accountLoad({ data: undefined, error: missing })).toBe(
			"unsupported"
		);
		for (const error of [
			broken,
			new ApiRequestError(401, "unauthorized", "Sign in"),
			new Error("Failed to fetch"),
		]) {
			expect(accountLoad({ data: undefined, error })).toBe("error");
		}
	});

	test("loads while there is neither", () => {
		expect(accountLoad({ data: undefined, error: null })).toBe("loading");
	});
});
