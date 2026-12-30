import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";

import {
	type Auth,
	CLIENT_IP_HEADER,
	createAuth,
	DISABLED_AUTH_PATHS,
} from "@alchemy/auth";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { LEGAL_VERSION } from "@alchemy/shared/legal";
import mongoose from "mongoose";

import { createTestApp } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * Security audit item 10: Better Auth's own session endpoints are closed
 * (the product has `/api/account/sessions*`), and a bearer token must be
 * the signed one from the `set-auth-token` header.
 */

const BASE = "https://api.test";
const ORIGIN = "https://app.test";

describe("closed Better Auth endpoints (API server)", () => {
	test("the audit's endpoints are on the list", () => {
		expect(DISABLED_AUTH_PATHS).toContain("/list-sessions");
		expect(DISABLED_AUTH_PATHS).toContain("/revoke-session");
		expect(DISABLED_AUTH_PATHS).toContain("/revoke-sessions");
		expect(DISABLED_AUTH_PATHS).toContain("/revoke-other-sessions");
		// #89 L3: the Billing card reads `/customer/state` only.
		expect(DISABLED_AUTH_PATHS).toContain("/customer/benefits/list");
		expect(DISABLED_AUTH_PATHS).toContain("/customer/orders/list");
		expect(DISABLED_AUTH_PATHS).toContain("/customer/subscriptions/list");
	});

	test("answers 404 itself, for every method, before Better Auth", async () => {
		const { app } = createTestApp();
		for (const path of DISABLED_AUTH_PATHS) {
			for (const method of ["GET", "POST", "DELETE"]) {
				const response = await app.request(`/api/auth${path}`, { method });
				expect(response.status).toBe(404);
				// The app's own error body, not the (fake) Better Auth handler's.
				expect(await response.json()).toMatchObject({
					error: { code: "not_found" },
				});
			}
		}
	});

	test("endpoints in use still reach Better Auth", async () => {
		const { app } = createTestApp();
		for (const path of [
			"/get-session",
			"/sign-in/email",
			"/sign-up/email",
			"/sign-out",
			"/request-password-reset",
			"/reset-password",
			"/verify-email",
			"/two-factor/verify-totp",
			"/customer/portal",
			"/customer/state",
			"/polar/webhooks",
		]) {
			const response = await app.request(`/api/auth${path}`, {
				method: "POST",
			});
			// The test app's fake handler answers every path with this body.
			expect(await response.text()).toBe("auth");
		}
	});
});

let mongo: TestMongo | null = null;
let auth: Auth;

beforeAll(async () => {
	mongo = await startTestMongo();
	if (!mongo) {
		return;
	}
	await createDb({ DATABASE_URL: mongo.uri });
	await syncIndexes();
	auth = createAuth(
		{
			BETTER_AUTH_SECRET: "s".repeat(32),
			BETTER_AUTH_URL: BASE,
			CORS_ORIGIN: ORIGIN,
			POLAR_SUCCESS_URL: `${ORIGIN}/success`,
		},
		mongoose.connection.getClient().db(),
		{ nodeEnv: "test" }
	);
}, 300_000);

afterAll(async () => {
	if (mongo) {
		await closeDb();
		await mongo.stop();
	}
});

beforeEach(async () => {
	if (mongo) {
		await Promise.all(
			["user", "session", "account", "verification", "rateLimit"].map((name) =>
				mongoose.connection.collection(name).deleteMany({})
			)
		);
	}
});

const itMongo = mongoTest(() => mongo);

function call(
	method: "GET" | "POST",
	path: string,
	options: { body?: unknown; headers?: Record<string, string> } = {}
): Promise<Response> {
	return auth.handler(
		new Request(`${BASE}/api/auth${path}`, {
			body:
				options.body === undefined ? undefined : JSON.stringify(options.body),
			headers: {
				[CLIENT_IP_HEADER]: "203.0.113.50",
				origin: ORIGIN,
				...(options.body === undefined
					? {}
					: { "content-type": "application/json" }),
				...options.headers,
			},
			method,
		})
	);
}

/** Sign up (no verification sender in tests: signed in at once). */
async function signUp(email: string) {
	const response = await call("POST", "/sign-up/email", {
		body: {
			acceptTerms: true,
			email,
			name: "Ada",
			password: "password-123",
			termsVersion: LEGAL_VERSION,
		},
	});
	expect(response.status).toBe(200);
	const cookie = response.headers
		.getSetCookie()
		.map((value) => value.split(";")[0])
		.join("; ");
	return { bearer: response.headers.get("set-auth-token") ?? "", cookie };
}

interface SessionBody {
	user?: { email: string };
}

async function sessionUser(headers: Record<string, string>) {
	const response = await call("GET", "/get-session?disableCookieCache=true", {
		headers,
	});
	const text = await response.text();
	const body = (text ? JSON.parse(text) : null) as SessionBody | null;
	return body?.user?.email ?? null;
}

describe("limits per address (auth instance, mongo)", () => {
	itMongo("the session check has none, signing in keeps its own", async () => {
		const { cookie } = await signUp("eve@example.test");
		const checks = new Set<number>();
		for (let i = 0; i < 150; i += 1) {
			const response = await call("GET", "/get-session", {
				headers: { cookie },
			});
			checks.add(response.status);
		}
		expect([...checks]).toEqual([200]);

		const tries: number[] = [];
		for (let i = 0; i < 4; i += 1) {
			const response = await call("POST", "/sign-in/email", {
				body: { email: "eve@example.test", password: "wrong-password" },
			});
			tries.push(response.status);
		}
		expect(tries).toEqual([401, 401, 401, 429]);
	});
});

describe("closed Better Auth endpoints (auth instance, mongo)", () => {
	itMongo(
		"list-sessions and revoke-* are not found, with a valid session too",
		async () => {
			const { cookie } = await signUp("ada@example.test");
			expect(await sessionUser({ cookie })).toBe("ada@example.test");

			const listed = await call("GET", "/list-sessions", {
				headers: { cookie },
			});
			expect(listed.status).toBe(404);
			expect(await listed.text()).not.toContain("token");
			for (const path of [
				"/revoke-session",
				"/revoke-sessions",
				"/revoke-other-sessions",
			]) {
				const response = await call("POST", path, {
					body: { token: "x" },
					headers: { cookie },
				});
				expect(response.status).toBe(404);
			}
			// Nothing was revoked.
			expect(await sessionUser({ cookie })).toBe("ada@example.test");
			expect(
				await mongoose.connection.collection("session").countDocuments({})
			).toBe(1);
		}
	);

	itMongo(
		"a bearer token works only in its signed form (set-auth-token)",
		async () => {
			const { bearer } = await signUp("bea@example.test");
			expect(bearer).toContain(".");
			expect(await sessionUser({ authorization: `Bearer ${bearer}` })).toBe(
				"bea@example.test"
			);

			// The raw token as stored (and as other endpoints return it).
			const row = await mongoose.connection.collection("session").findOne({});
			const raw = String(row?.token ?? "");
			expect(raw.length).toBeGreaterThan(10);
			expect(raw).not.toContain(".");
			expect(await sessionUser({ authorization: `Bearer ${raw}` })).toBeNull();
			// A forged signature is refused as before.
			expect(
				await sessionUser({ authorization: `Bearer ${raw}.AAAA` })
			).toBeNull();
		}
	);
});
