import { describe, expect, test } from "bun:test";
import type { ApiKeyScope } from "@alchemy/shared/api-keys";
import { WalletDtoSchema } from "@alchemy/shared/credits";
import { Hono } from "hono";

import type { CreditsServices } from "../src/credits";
import { errorBody, toApiHttpError } from "../src/lib/errors";
import { createAiRoutes } from "../src/routes/ai";
import { createWalletRoutes } from "../src/routes/wallet";
import type { AppDeps, AppEnv, Principal, SessionUser } from "../src/types";
import { testConfig } from "./helpers/app";
import { createTestCredits, TEST_MODEL } from "./helpers/credits-fakes";

/**
 * Credits wallet routes and the AI routes' refusals (30 Nov 2026), on a
 * Hono app whose caller is already signed in (the session middleware sees
 * the user and lets the request through), so no database is needed. The
 * AI tests only cover answers refused before any model call.
 */

const ACCOUNT = "user-1";
const MINUTE = 60_000;

const USER = {
	createdAt: new Date("2026-01-01T00:00:00.000Z"),
	email: "owner@example.test",
	emailVerified: true,
	id: ACCOUNT,
	image: null,
	name: "Owner",
	updatedAt: new Date("2026-01-01T00:00:00.000Z"),
} as unknown as SessionUser;

const SESSION: Principal = {
	keyId: null,
	scope: null,
	sessionId: "s-1",
	userId: ACCOUNT,
};

function apiKey(scope: ApiKeyScope): Principal {
	return { keyId: "key-1", scope, userId: ACCOUNT };
}

/** The wallet and AI routes as `principal` calls them. */
function appFor(credits: CreditsServices, principal: Principal = SESSION) {
	const deps = {
		config: testConfig({ aiModel: TEST_MODEL, googleApiKey: "test-key" }),
		credits,
	} as unknown as AppDeps;
	const app = new Hono<AppEnv>();
	app.onError((error, c) => {
		const http = toApiHttpError(error);
		return c.json(
			errorBody(http.code, http.message, http.details),
			http.status
		);
	});
	app.use("*", async (c, next) => {
		c.set("user", USER);
		c.set("principal", principal);
		await next();
	});
	app.route("/", createWalletRoutes(deps));
	app.route("/", createAiRoutes(deps));
	return app;
}

function chat(app: Hono<AppEnv>) {
	return app.request("/ai", {
		body: JSON.stringify({
			messages: [
				{ id: "m1", parts: [{ text: "Hello", type: "text" }], role: "user" },
			],
		}),
		headers: { "content-type": "application/json" },
		method: "POST",
	});
}

describe("GET /api/wallet", () => {
	test("shows the signed-in account's wallet", async () => {
		const { credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 42.5);
		const response = await appFor(credits).request("/api/wallet");
		expect(response.status).toBe(200);
		const body = WalletDtoSchema.parse(await response.json());
		expect(body).toMatchObject({
			aiHoldCredits: 10,
			balanceCredits: 42.5,
			billingEnabled: true,
			spendableCredits: 42.5,
			state: "ok",
		});
	});

	test("says billing is off, without calling Polar", async () => {
		const { credits, polar } = createTestCredits({ billingEnabled: false });
		const response = await appFor(credits).request("/api/wallet");
		expect(await response.json()).toMatchObject({
			billingEnabled: false,
			state: "off",
		});
		expect(polar?.readBalanceCalls).toBe(0);
	});

	test("an owner key on all servers with the billing permission may read it", async () => {
		const { credits } = createTestCredits();
		const key = apiKey({
			ownerKey: true,
			permissions: ["billing"],
			serverIds: "*",
		});
		expect((await appFor(credits, key).request("/api/wallet")).status).toBe(
			200
		);
	});

	test("a key without billing, a member key or a key for some servers is refused", async () => {
		const { credits, polar } = createTestCredits();
		const keys: ApiKeyScope[] = [
			{ ownerKey: true, permissions: ["console.read"], serverIds: "*" },
			{ ownerKey: false, permissions: ["billing"], serverIds: "*" },
			{ ownerKey: true, permissions: ["billing"], serverIds: ["srv-1"] },
		];
		for (const scope of keys) {
			const app = appFor(credits, apiKey(scope));
			for (const path of ["/api/wallet", "/api/wallet/charges"]) {
				const response = await app.request(path);
				expect(response.status).toBe(403);
				expect(await response.json()).toMatchObject({
					error: { code: "forbidden" },
				});
			}
		}
		expect(polar?.readBalanceCalls).toBe(0);
	});
});

describe("GET /api/wallet/charges", () => {
	test("lists the latest charges, newest first, up to the limit", async () => {
		const { clock, credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 100);
		for (const id of ["order-a", "order-b", "order-c"]) {
			clock.advance(MINUTE);
			await credits.walletPort.debit(ACCOUNT, 1, id, "Add-on");
		}
		const response = await appFor(credits).request(
			"/api/wallet/charges?limit=2"
		);
		expect(response.status).toBe(200);
		const { charges } = (await response.json()) as {
			charges: { id: string; pending: boolean }[];
		};
		expect(charges.map((charge) => charge.id)).toEqual([
			"purchase:user-1:order-c",
			"purchase:user-1:order-b",
		]);
		expect(charges.every((charge) => charge.pending)).toBe(true);
	});

	test("refuses a limit outside 1 to 50", async () => {
		const { credits } = createTestCredits();
		const app = appFor(credits);
		for (const limit of ["0", "51", "two"]) {
			const response = await app.request(`/api/wallet/charges?limit=${limit}`);
			expect(response.status).toBe(400);
		}
	});
});

describe("POST /ai refusals (before any model call)", () => {
	test("an empty wallet answers 402 credits_empty with what is needed", async () => {
		const { credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 4);
		const response = await chat(appFor(credits));
		expect(response.status).toBe(402);
		expect(await response.json()).toMatchObject({
			error: {
				code: "credits_empty",
				details: { neededCredits: 10, owedCredits: 0, spendableCredits: 4 },
			},
		});
	});

	test("a balance below zero answers 402 credits_empty with the amount owed", async () => {
		const { credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 20);
		polar?.consumed.set(ACCOUNT, 23);
		const response = await chat(appFor(credits));
		expect(response.status).toBe(402);
		expect(await response.json()).toMatchObject({
			error: { code: "credits_empty", details: { owedCredits: 3 } },
		});
	});

	test("billing on without a Polar port answers 503 credits_unavailable", async () => {
		const { credits } = createTestCredits({ polar: null });
		const response = await chat(appFor(credits));
		expect(response.status).toBe(503);
		expect(await response.json()).toMatchObject({
			error: { code: "credits_unavailable" },
		});
	});

	test("the site's daily cap answers 503 ai_daily_cap, also with billing off", async () => {
		const { credits } = createTestCredits({ billingEnabled: false });
		for (let i = 0; i < 20; i += 1) {
			await credits.ai.begin({
				accountId: "someone-else",
				label: "AI assistant",
				model: TEST_MODEL,
				serverId: null,
			});
		}
		const response = await chat(appFor(credits));
		expect(response.status).toBe(503);
		expect(await response.json()).toMatchObject({
			error: {
				code: "ai_daily_cap",
				details: { resetsAt: "2026-12-02T00:00:00.000Z" },
			},
		});
	});
});
