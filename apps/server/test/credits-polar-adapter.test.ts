import { afterEach, describe, expect, test } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { POLAR_VERSION_HEADER } from "@alchemy/auth/lib/polar-version";

import {
	installPolarCustomerLinks,
	NO_POLAR_CUSTOMER_LINKS,
} from "../src/billing/polar-shared-customer";
import { loadConfig } from "../src/config";
import type { CreditUsageEvent } from "../src/credits/polar-credits";
import { creditsFor, polarCreditsFor } from "../src/credits/wiring";
import { testConfig } from "./helpers/app";
import { TEST_PACK_PRODUCTS } from "./helpers/credits-fakes";

/**
 * The wallet's Polar calls (#80) against a fake network, and what turns
 * them on. No test here reaches Polar: every request ends in `fetcher`.
 */

const ACCOUNT = "user-1";
const POLAR = "https://sandbox-api.polar.sh";
const CONFIG = {
	polarAccessToken: "test-token",
	polarProducts: { ...TEST_PACK_PRODUCTS },
	polarServer: "sandbox" as const,
};

interface Call {
	body: unknown;
	method: string;
	path: string;
}

/** The adapters on a network that gives `answers` in order. */
function adapters(...answers: { body?: unknown; status?: number }[]) {
	const calls: Call[] = [];
	const ingested: unknown[] = [];
	const polar = {
		events: {
			ingest: (request: unknown) => {
				ingested.push(request);
				return Promise.resolve({ inserted: 1 });
			},
		},
	} as unknown as Pick<PolarClient, "events">;
	const ports = polarCreditsFor(CONFIG, polar, async (request) => {
		const text = await request.text();
		calls.push({
			body: text ? JSON.parse(text) : null,
			method: request.method,
			path: request.url.replace(POLAR, ""),
		});
		expect(request.headers.get("authorization")).toBe("Bearer test-token");
		expect(request.headers.get(POLAR_VERSION_HEADER)).toBe("2027-01");
		const answer = answers.shift() ?? { status: 500 };
		return Response.json(answer.body ?? {}, { status: answer.status ?? 200 });
	});
	if (!ports) {
		throw new Error("credits are not set up");
	}
	return { ...ports, calls, ingested };
}

/** The account pays through a Polar customer of another product (#53). */
function linkAccount(): void {
	installPolarCustomerLinks({
		...NO_POLAR_CUSTOMER_LINKS,
		customerIdOf: () => Promise.resolve("polar-customer"),
	});
}

afterEach(() => {
	installPolarCustomerLinks(NO_POLAR_CUSTOMER_LINKS);
});

describe("dormant without its settings", () => {
	const client = {} as PolarClient;

	test("no Polar port without a client, a token or a pack product", () => {
		expect(polarCreditsFor(CONFIG, null)).toBeNull();
		expect(
			polarCreditsFor({ ...CONFIG, polarAccessToken: null }, client)
		).toBeNull();
		expect(
			polarCreditsFor(
				{ ...CONFIG, polarProducts: { spark: "product-spark" } },
				client
			)
		).toBeNull();
	});

	test("packs need a product, auto top-up its own switch too", () => {
		const wired = (creditsAutoTopUp: boolean, products: boolean) =>
			creditsFor({
				alert: () => Promise.resolve(),
				config: testConfig({
					billingMode: "usage",
					creditsAutoTopUp,
					polarAccessToken: "test-token",
					polarProducts: products ? { ...TEST_PACK_PRODUCTS } : {},
				}),
				polar: client,
			});
		const none = wired(true, false);
		expect(none.packs.offered()).toEqual([]);
		expect(none.autoTopUp.available).toBe(false);
		expect(none.outbox).toBeNull();
		expect(none.packRefunds).toBeNull();
		const packsOnly = wired(false, true);
		expect(packsOnly.packs.offered()).toHaveLength(3);
		expect(packsOnly.autoTopUp.available).toBe(false);
		expect(wired(true, true).autoTopUp.available).toBe(true);
	});

	test("CREDITS_AUTO_TOPUP is on only when it is exactly 1", () => {
		const flag = (value: unknown) =>
			loadConfig({
				BETTER_AUTH_SECRET: "s".repeat(32),
				BETTER_AUTH_URL: "https://api.example.com",
				BILLING_MODE: "usage",
				CORS_ORIGIN: "https://app.example.com",
				CREDITS_AUTO_TOPUP: value,
				DATABASE_URL: "mongodb://localhost/test",
				HCLOUD_TOKEN: "hcloud-token",
				MAX_SERVERS_PER_USER: 5,
				NODE_ENV: "production",
				POLAR_ACCESS_TOKEN: "polar-access",
				POLAR_PRODUCTS: "{}",
				POLAR_SERVER: "production",
				POLAR_SUCCESS_URL: "https://app.example.com/dashboard",
				POLAR_WEBHOOK_SECRET: "polar-webhook",
				PROVISIONER_DRIVER: "alchemy",
			} as never).creditsAutoTopUp;
		for (const value of [undefined, "", "0", "true", "yes", "11"]) {
			expect(flag(value)).toBe(false);
		}
		expect(flag("1")).toBe(true);
	});
});

describe("the credits meter", () => {
	test("reads the balance by external ids; an unknown customer has zeros", async () => {
		const { calls, credits } = adapters(
			{
				body: {
					items: [{ balance: 7.5, consumed_units: 2.5, credited_units: 10 }],
				},
			},
			{ body: { items: [] } }
		);
		expect(await credits.readBalance(ACCOUNT)).toEqual({
			balance: 7.5,
			consumedUnits: 2.5,
			creditedUnits: 10,
		});
		expect(await credits.readBalance(ACCOUNT)).toEqual({
			balance: 0,
			consumedUnits: 0,
			creditedUnits: 0,
		});
		expect(calls[0]).toEqual({
			body: null,
			method: "GET",
			path: "/v1/customer-meters/?external_customer_id=user-1&external_meter_id=credits&limit=1",
		});
	});

	test("an error or an unknown answer throws with its status", async () => {
		const { credits } = adapters(
			{ body: { detail: "secret" }, status: 503 },
			{ body: { rows: [] } }
		);
		await expect(credits.readBalance(ACCOUNT)).rejects.toMatchObject({
			message: "Polar answered 503 to GET /v1/customer-meters/",
			statusCode: 503,
		});
		await expect(credits.readBalance(ACCOUNT)).rejects.toMatchObject({
			statusCode: 502,
		});
	});

	test("usage events go through the SDK client, none for an empty list", async () => {
		const { credits, ingested } = adapters();
		const event: CreditUsageEvent = {
			externalCustomerId: ACCOUNT,
			externalId: "charge-1",
			metadata: { credits: 1 },
			name: "credits.usage",
			timestamp: new Date("2026-12-01T10:00:00.000Z"),
		};
		await credits.ingestCharges([]);
		await credits.ingestCharges([event]);
		expect(ingested).toEqual([{ events: [event] }]);
	});

	test("credits back name customer and meter both by external id", async () => {
		const { calls, credits } = adapters({ status: 201 });
		await credits.creditRefund(ACCOUNT, 5, "refund-1");
		expect(calls).toEqual([
			{
				body: {
					external_customer_id: ACCOUNT,
					external_id: "refund-1",
					external_meter_id: "credits",
					rollover: true,
					units: 5,
				},
				method: "POST",
				path: "/v1/customer-meters/credits",
			},
		]);
	});

	test("or both by Polar id for a linked account, reading the meter id once", async () => {
		linkAccount();
		const { calls, credits } = adapters(
			{ body: { id: "meter-1" } },
			{ status: 201 },
			{ status: 201 }
		);
		await credits.creditRefund(ACCOUNT, 5, "refund-1");
		await credits.creditRefund(ACCOUNT, 6, "refund-2");
		expect(calls.map(({ path }) => path)).toEqual([
			"/v1/meters/external/credits",
			"/v1/customer-meters/credits",
			"/v1/customer-meters/credits",
		]);
		expect(calls[1]?.body).toEqual({
			customer_id: "polar-customer",
			external_id: "refund-1",
			meter_id: "meter-1",
			rollover: true,
			units: 5,
		});
	});

	test("lists only refunds that succeeded, and which ones Polar revoked", async () => {
		const row = {
			amount: 1000,
			created_at: "2026-12-01T10:00:00Z",
			id: "refund-1",
			reason: "customer_request",
			revoke_benefits: false,
			status: "succeeded",
		};
		const { calls, credits } = adapters({
			body: {
				items: [
					row,
					{ ...row, id: "refund-2", status: "pending" },
					{ ...row, id: "refund-3", status: "failed" },
					{ ...row, id: "refund-4", revoke_benefits: true },
					{ ...row, id: "refund-5", reason: "dispute_prevention" },
				],
			},
		});
		const refunds = await credits.packRefunds("order-1");
		const revoked = refunds.map((refund) => [refund.id, refund.creditsRevoked]);
		expect(revoked).toEqual([
			["refund-1", false],
			["refund-4", true],
			["refund-5", true],
		]);
		expect(refunds[0]).toMatchObject({
			amountCents: 1000,
			at: new Date("2026-12-01T10:00:00.000Z"),
		});
		expect(calls[0]?.path).toBe("/v1/refunds/?limit=100&order_id=order-1");
	});
});

describe("orders on a saved payment method", () => {
	const REQUEST = {
		accountId: ACCOUNT,
		attemptId: "attempt-1",
		packId: "pack-1000",
		priceCents: 1000,
	};

	test("makes a draft of the pack's product", async () => {
		const { calls, topUps } = adapters({
			body: { id: "order-1", net_amount: 1000, status: "draft" },
			status: 201,
		});
		expect(await topUps.createOrder(REQUEST)).toEqual({
			orderId: "order-1",
			status: "created",
		});
		expect(calls).toEqual([
			{
				body: {
					external_customer_id: ACCOUNT,
					metadata: { autoTopUp: "attempt-1", creditPack: "pack-1000" },
					product_id: "product-1000",
				},
				method: "POST",
				path: "/v1/orders/",
			},
		]);
	});

	test("refuses a dearer order, a missing permission and a missing customer", async () => {
		const { topUps } = adapters(
			{ body: { id: "order-1", net_amount: 1001, status: "draft" } },
			{ status: 403 },
			{ status: 422 }
		);
		for (const reason of [
			"pack_problem",
			"not_enabled_by_polar",
			"payment_failed",
		]) {
			expect(await topUps.createOrder(REQUEST)).toMatchObject({
				reason,
				status: "refused",
			});
		}
	});

	test("a charge is paid, pending or refused as Polar says", async () => {
		const { calls, topUps } = adapters(
			{ body: { id: "order-1", status: "paid" } },
			{ body: { id: "order-1", status: "pending" } },
			{ status: 402 },
			{ status: 403 }
		);
		expect(await topUps.chargeOrder("order-1")).toEqual({ status: "paid" });
		expect(await topUps.chargeOrder("order-1")).toEqual({ status: "pending" });
		expect(await topUps.chargeOrder("order-1")).toEqual({
			reason: "payment_failed",
			status: "refused",
		});
		expect(await topUps.chargeOrder("order-1")).toEqual({
			reason: "not_enabled_by_polar",
			status: "refused",
		});
		expect(calls[0]).toMatchObject({
			method: "POST",
			path: "/v1/orders/order-1/finalize",
		});
	});

	test("an order that is no longer a draft is read, not charged again", async () => {
		const { calls, topUps } = adapters(
			{ status: 412 },
			{ body: { id: "order-1", status: "paid" } }
		);
		expect(await topUps.chargeOrder("order-1")).toEqual({ status: "paid" });
		expect(calls.map(({ method }) => method)).toEqual(["POST", "GET"]);
	});

	test("an unclear answer throws, so nobody takes it for a refusal", async () => {
		const { topUps } = adapters({ status: 500 }, { status: 429 }, {});
		await expect(topUps.createOrder(REQUEST)).rejects.toMatchObject({
			statusCode: 500,
		});
		await expect(topUps.chargeOrder("order-1")).rejects.toMatchObject({
			statusCode: 429,
		});
		await expect(topUps.chargeOrder("order-1")).rejects.toMatchObject({
			statusCode: 502,
		});
	});

	test("a refunded order counts as paid, an unknown status as pending", async () => {
		const statuses = ["draft", "paid", "refunded", "void", "something_new"];
		const { topUps } = adapters(
			...statuses.map((status) => ({ body: { id: "order-1", status } }))
		);
		const states: string[] = [];
		for (const _ of statuses) {
			states.push(await topUps.orderState("order-1"));
		}
		expect(states).toEqual(["draft", "paid", "paid", "void", "pending"]);
	});
});
