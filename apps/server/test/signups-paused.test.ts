import { describe, expect, test } from "bun:test";
import { currentOpenLocations } from "@alchemy/shared/open-locations";
import {
	SIGNUPS_PAUSED_CODE,
	SIGNUPS_PAUSED_MESSAGE,
} from "@alchemy/shared/signups-paused";

import { loadConfig } from "../src/config";
import { ApiHttpError } from "../src/lib/errors";
import { isSignUpPath } from "../src/lib/signups-paused";
import { catalogFeatures } from "../src/routes/catalog";
import { validateWaitlistInput } from "../src/services/waitlist";
import { createTestApp, testConfig } from "./helpers/app";

/*
 * SIGNUPS_PAUSED=1: a sign-up answers 403 `signups_paused` as JSON with the
 * normal CORS headers (so the web can read and show it, unlike an edge block
 * page), the catalog says so, and everything else in auth keeps working.
 */

const ORIGIN = "https://app.test";

function signUp(app: ReturnType<typeof createTestApp>["app"], path: string) {
	return app.request(path, {
		body: JSON.stringify({
			email: "a@example.com",
			name: "A",
			password: "a-long-password",
		}),
		headers: { "content-type": "application/json", origin: ORIGIN },
		method: "POST",
	});
}

describe("SIGNUPS_PAUSED (config)", () => {
	const env = (overrides: Record<string, unknown>) =>
		({
			BETTER_AUTH_SECRET: "s".repeat(32),
			BETTER_AUTH_URL: "https://api.example.com",
			BILLING_MODE: "disabled",
			CORS_ORIGIN: ORIGIN,
			DATABASE_URL: "mongodb://localhost/test",
			MAX_SERVERS_PER_USER: 5,
			NODE_ENV: "test",
			...overrides,
		}) as never;

	test('is on only for exactly "1"', () => {
		expect(loadConfig(env({})).signupsPaused).toBe(false);
		expect(testConfig().signupsPaused).toBe(false);
		expect(loadConfig(env({ SIGNUPS_PAUSED: "1" })).signupsPaused).toBe(true);
		for (const value of ["0", "", "true", "yes", "on", "11"]) {
			expect(loadConfig(env({ SIGNUPS_PAUSED: value })).signupsPaused).toBe(
				false
			);
		}
	});
});

describe("the sign-up guard", () => {
	test("paused: 403 JSON signups_paused, with CORS headers", async () => {
		const { app } = createTestApp({ config: { signupsPaused: true } });
		for (const path of [
			"/api/auth/sign-up/email",
			"/api/auth/sign-up/email/",
			"/api/auth/Sign-Up/Email",
		]) {
			const response = await signUp(app, path);
			expect(response.status).toBe(403);
			expect(response.headers.get("content-type")).toContain(
				"application/json"
			);
			expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
			expect(await response.json()).toEqual({
				error: { code: SIGNUPS_PAUSED_CODE, message: SIGNUPS_PAUSED_MESSAGE },
			});
		}
	});

	test("paused: the browser's preflight still passes", async () => {
		const { app } = createTestApp({ config: { signupsPaused: true } });
		const response = await app.request("/api/auth/sign-up/email", {
			headers: {
				"access-control-request-method": "POST",
				origin: ORIGIN,
			},
			method: "OPTIONS",
		});
		expect(response.status).toBeLessThan(300);
		expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
	});

	test("paused: sign-in and the rest of auth still reach Better Auth", async () => {
		const { app } = createTestApp({ config: { signupsPaused: true } });
		const response = await signUp(app, "/api/auth/sign-in/email");
		// The fake Better Auth handler of the test app answers 404 "auth".
		expect(response.status).toBe(404);
		expect(await response.text()).toBe("auth");
	});

	test("not paused: a sign-up reaches Better Auth", async () => {
		const { app } = createTestApp();
		const response = await signUp(app, "/api/auth/sign-up/email");
		expect(await response.text()).toBe("auth");
	});

	test("only the sign-up route matches", () => {
		expect(isSignUpPath("/api/auth/sign-up/email")).toBe(true);
		expect(isSignUpPath("/api/auth/sign-up/email//")).toBe(true);
		expect(isSignUpPath("/api/auth/sign-in/email")).toBe(false);
		expect(isSignUpPath("/api/auth/sign-up/emails")).toBe(false);
		expect(isSignUpPath("/sign-up/email")).toBe(false);
	});
});

describe("catalog features", () => {
	test("signupsPaused is sent only while paused", () => {
		expect("signupsPaused" in catalogFeatures(testConfig())).toBe(false);
		expect(
			catalogFeatures(testConfig({ signupsPaused: true })).signupsPaused
		).toBe(true);
	});
});

describe("the sign-up waitlist", () => {
	test("an entry names a region and no plan", () => {
		const [open] = currentOpenLocations();
		if (!open) {
			throw new Error("no open location");
		}
		expect(() =>
			validateWaitlistInput({
				email: "a@example.com",
				location: open,
				reason: "signups_paused",
			})
		).not.toThrow();
		expect(() =>
			validateWaitlistInput({
				email: "a@example.com",
				location: open,
				planId: "spark",
				reason: "signups_paused",
			})
		).toThrow(ApiHttpError);
	});
});
