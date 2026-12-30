/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { accountLoad, firstLoadFailed } from "./account-load";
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

describe("a settings card whose read failed (#269)", () => {
	test("keeps the loaded settings when a later read fails", () => {
		for (const error of [null, broken, missing]) {
			expect(firstLoadFailed({ data: { webhook: null }, error })).toBe(false);
		}
	});

	test("offers another try when the first read failed", () => {
		for (const error of [broken, missing, new Error("Failed to fetch")]) {
			expect(firstLoadFailed({ data: undefined, error })).toBe(true);
		}
	});

	test("waits while the first read runs", () => {
		expect(firstLoadFailed({ data: undefined, error: null })).toBe(false);
	});
});
