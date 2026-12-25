/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { sessionCheckFailed } from "./signed-in-hint";

describe("sessionCheckFailed", () => {
	test("a busy, restarting or unreachable API is not a sign-out", () => {
		for (const error of [{ status: 429 }, { status: 503 }, {}]) {
			expect(sessionCheckFailed({ error, signedIn: false })).toBe(true);
		}
	});

	test("an empty session and a 401 mean signed out", () => {
		expect(sessionCheckFailed({ error: null, signedIn: false })).toBe(false);
		expect(
			sessionCheckFailed({ error: { status: 401 }, signedIn: false })
		).toBe(false);
	});

	test("a session that is still known needs no new check", () => {
		expect(
			sessionCheckFailed({ error: { status: 503 }, signedIn: true })
		).toBe(false);
	});
});
