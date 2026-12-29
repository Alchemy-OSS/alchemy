import { describe, expect, test } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import type { ApiKeyScope } from "@alchemy/shared/api-keys";
import {
	AutoTopUpDtoSchema,
	CreditPacksResponseSchema,
} from "@alchemy/shared/credits-top-up";
import { Hono } from "hono";

import { errorBody, toApiHttpError } from "../src/lib/errors";
import { createWalletRoutes } from "../src/routes/wallet";
import type { AppDeps, AppEnv, Principal, SessionUser } from "../src/types";
import { testConfig } from "./helpers/app";
import {
	createTestCredits,
	FakePolarCredits,
	TEST_PACK_PRODUCTS,
	type TestCreditsOptions,
} from "./helpers/credits-fakes";
import { FakePolarTopUps } from "./helpers/credits-top-up-fakes";

/**
 * The credit pack and auto top-up routes (#80), on a Hono app whose caller
 * is already signed in, like `credits-routes.test.ts`.
 */

const ACCOUNT = "user-1";
const USER = {
	email: "owner@example.test",
	id: ACCOUNT,
	name: "Owner",
} as unknown as SessionUser;
const SESSION: Principal = {
	keyId: null,
	scope: null,
	sessionId: "s-1",
	userId: ACCOUNT,
};
const OWNER_KEY: ApiKeyScope = {
	ownerKey: true,
	permissions: ["billing"],
	serverIds: "*",
};
const SETTINGS = {
	consent: true,
	enabled: true,
	monthlyCapCents: 5000,
	packId: "pack-1000",
	thresholdCredits: 200,
};

function apiKey(scope: ApiKeyScope): Principal {
	return { keyId: "key-1", scope, userId: ACCOUNT };
}

function world(
	principal: Principal = SESSION,
	options: TestCreditsOptions = {}
) {
	const polar = new FakePolarCredits();
	const sold: unknown[] = [];
	const checkouts = {
		create: (request: unknown) => {
			sold.push(request);
			return Promise.resolve({ url: "https://polar.example/checkout" });
		},
	} as unknown as Pick<PolarClient["checkouts"], "create">;
	const { autoTopUps, credits } = createTestCredits({
		checkouts: { checkouts },
		polar,
		products: TEST_PACK_PRODUCTS,
		topUps: new FakePolarTopUps(polar),
		...options,
	});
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
	app.route(
		"/",
		createWalletRoutes({ config: testConfig(), credits } as unknown as AppDeps)
	);
	return {
		autoTopUps,
		send: async (method: string, path: string, body?: unknown) =>
			await app.request(`/api/wallet/${path}`, {
				body: body === undefined ? undefined : JSON.stringify(body),
				headers: { "content-type": "application/json" },
				method,
			}),
		sold,
	};
}

describe("credit pack routes", () => {
	test("list the packs and open the checkout of one", async () => {
		const { send, sold } = world();
		const list = await send("GET", "packs");
		expect(list.status).toBe(200);
		const { packs } = CreditPacksResponseSchema.parse(await list.json());
		expect(packs.map(({ id }) => id)).toEqual([
			"pack-1000",
			"pack-2500",
			"pack-5000",
		]);
		const checkout = await send("POST", "checkout", { packId: "pack-1000" });
		expect(checkout.status).toBe(200);
		expect(await checkout.json()).toEqual({
			checkoutUrl: "https://polar.example/checkout",
		});
		expect(sold).toHaveLength(1);
	});

	test("sell nothing without a pack product", async () => {
		const { send, sold } = world(SESSION, { products: {} });
		expect(await (await send("GET", "packs")).json()).toEqual({ packs: [] });
		const checkout = await send("POST", "checkout", { packId: "pack-1000" });
		expect(checkout.status).toBe(404);
		expect(await checkout.json()).toMatchObject({
			error: { code: "credit_pack_unavailable" },
		});
		expect(sold).toEqual([]);
	});
});

describe("auto top-up routes", () => {
	test("save the settings only with consent and within the limits", async () => {
		const { autoTopUps, send } = world();
		const noConsent = await send("PUT", "auto-top-up", {
			...SETTINGS,
			consent: false,
		});
		expect(noConsent.status).toBe(422);
		expect(await noConsent.json()).toMatchObject({
			error: { code: "auto_top_up_consent_required" },
		});
		for (const change of [
			{ monthlyCapCents: 999 },
			{ monthlyCapCents: 50_001 },
			{ thresholdCredits: 49 },
			{ thresholdCredits: 5001 },
		]) {
			const refused = await send("PUT", "auto-top-up", {
				...SETTINGS,
				...change,
			});
			expect(refused.status).toBe(400);
		}
		expect(autoTopUps.records.size).toBe(0);

		expect((await send("PUT", "auto-top-up", SETTINGS)).status).toBe(200);
		const view = AutoTopUpDtoSchema.parse(
			await (await send("GET", "auto-top-up")).json()
		);
		expect(view).toMatchObject({
			available: true,
			enabled: true,
			monthlyCapCents: 5000,
		});
	});

	test("no API key can agree to charges, not even an owner key", async () => {
		const { autoTopUps, send } = world(apiKey(OWNER_KEY));
		expect((await send("GET", "auto-top-up")).status).toBe(200);
		const response = await send("PUT", "auto-top-up", SETTINGS);
		expect(response.status).toBe(403);
		expect(await response.json()).toMatchObject({
			error: { code: "session_required" },
		});
		expect(autoTopUps.records.size).toBe(0);
	});
});

test("a key without the wallet's scope gets 403 on every route", async () => {
	for (const scope of [
		{ ...OWNER_KEY, permissions: ["console.read"] },
		{ ...OWNER_KEY, ownerKey: false },
		{ ...OWNER_KEY, serverIds: ["srv-1"] },
	] as ApiKeyScope[]) {
		const { send, sold } = world(apiKey(scope));
		for (const [method, path, body] of [
			["GET", "packs"],
			["POST", "checkout", { packId: "pack-1000" }],
			["GET", "auto-top-up"],
			["PUT", "auto-top-up", SETTINGS],
		] as [string, string, unknown?][]) {
			expect((await send(method, path, body)).status).toBe(403);
		}
		expect(sold).toEqual([]);
	}
});
