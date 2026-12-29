import { describe, expect, test } from "bun:test";
import type { PolarWebhookHandlers } from "@alchemy/auth";
import type { PolarClient } from "@alchemy/auth/lib/payments";

import { refundedCredits } from "../src/credits/pack-refunds";
import type { PackRefund } from "../src/credits/polar-credits";
import { creditPackWebhooksFor } from "../src/credits/wiring";
import {
	createTestCredits,
	FakePolarCredits,
	polarError,
	TEST_PACK_PRODUCTS,
	type TestCreditsOptions,
} from "./helpers/credits-fakes";

/**
 * Credit packs (#80): what is on sale, the checkout, and the webhooks. A
 * payment credits the wallet once however often its webhook comes, and a
 * refunded pack leaves no credits behind.
 */

const ACCOUNT = "user-1";
const ORDER = "order-1";
const USER = { email: "owner@example.test", id: ACCOUNT, name: "Owner" };
const REFUNDED_AT = new Date("2026-12-01T09:00:00.000Z");

type Checkouts = Pick<PolarClient["checkouts"], "create">;
type OrderPayload = Parameters<
	NonNullable<PolarWebhookHandlers["onOrderPaid"]>
>[0];
type RefundPayload = Parameters<
	NonNullable<PolarWebhookHandlers["onOrderRefunded"]>
>[0];

function world(options: TestCreditsOptions = {}) {
	const requests: unknown[] = [];
	const polar = new FakePolarCredits();
	const checkouts = {
		create: (request: unknown) => {
			requests.push(request);
			return polar.failWith
				? Promise.reject(polar.failWith)
				: Promise.resolve({ url: "https://polar.example/checkout" });
		},
	} as unknown as Checkouts;
	const made = createTestCredits({
		checkouts: { checkouts },
		polar,
		products: TEST_PACK_PRODUCTS,
		...options,
	});
	const others: string[] = [];
	const inner: PolarWebhookHandlers = {
		onOrderPaid: (payload) => {
			others.push(`paid:${payload.data.id}`);
			return Promise.resolve();
		},
		onOrderRefunded: (payload) => {
			others.push(`refunded:${payload.data.id}`);
			return Promise.resolve();
		},
	};
	const webhooks = creditPackWebhooksFor(
		{ polarProducts: { ...TEST_PACK_PRODUCTS } },
		inner,
		() => made.credits
	);
	const order = (productId = "product-1000") => ({
		data: {
			customer: { externalId: ACCOUNT },
			id: ORDER,
			netAmount: 1000,
			productId,
		},
	});
	return {
		...made,
		others,
		paid: async (productId?: string) =>
			await webhooks.onOrderPaid?.(
				order(productId) as unknown as OrderPayload
			),
		polar,
		refunded: async (productId?: string) =>
			await webhooks.onOrderRefunded?.(
				order(productId) as unknown as RefundPayload
			),
		requests,
	};
}

function refund(change: Partial<PackRefund> = {}): PackRefund {
	return {
		amountCents: 1000,
		at: REFUNDED_AT,
		creditsRevoked: false,
		id: "refund-1",
		...change,
	};
}

describe("credit packs on sale", () => {
	test("none without a product, without Polar or with billing off", () => {
		for (const options of [
			{ products: {} },
			{ checkouts: null },
			{ billingEnabled: false },
		]) {
			expect(world(options).credits.packs.list()).toEqual({ packs: [] });
		}
	});

	test("only the packs with a product, cheapest first", () => {
		const { credits } = world({
			products: {
				"credits-pack-1000": "product-1000",
				"credits-pack-5000": "product-5000",
				spark: "product-spark",
			},
		});
		expect(credits.packs.list().packs).toEqual([
			{ credits: 1000, id: "pack-1000", priceCents: 1000 },
			{ credits: 5000, id: "pack-5000", priceCents: 5000 },
		]);
	});

	test("the checkout sells the one product to the signed-in account", async () => {
		const { credits, requests } = world();
		expect(await credits.packs.checkout(USER, "pack-2500")).toEqual({
			checkoutUrl: "https://polar.example/checkout",
		});
		expect(requests).toEqual([
			{
				customerEmail: USER.email,
				customerName: USER.name,
				externalCustomerId: ACCOUNT,
				metadata: { creditPack: "pack-2500" },
				products: ["product-2500"],
				successUrl: "https://alchemy.test/account/wallet?credits=added",
			},
		]);
	});

	test("refuses an unknown pack, billing off and an unpaid account", async () => {
		const { credits, requests } = world();
		await expect(credits.packs.checkout(USER, "pack-1")).rejects.toMatchObject({
			code: "credit_pack_unavailable",
			status: 404,
		});
		await expect(
			world({ billingEnabled: false }).credits.packs.checkout(USER, "pack-1000")
		).rejects.toMatchObject({ code: "billing_disabled", status: 409 });
		const unpaid = world({ unpaid: new Set([ACCOUNT]) });
		await expect(
			unpaid.credits.packs.checkout(USER, "pack-1000")
		).rejects.toMatchObject({ status: 402 });
		expect([...requests, ...unpaid.requests]).toEqual([]);
	});

	test("a Polar failure answers 502 without its text", async () => {
		const { credits, polar } = world();
		polar.failWith = polarError(500, "secret detail");
		await expect(
			credits.packs.checkout(USER, "pack-1000")
		).rejects.toMatchObject({
			code: "checkout_failed",
			message: "Could not create the checkout. Please try again.",
			status: 502,
		});
	});
});

describe("a paid credit pack", () => {
	test("shows Polar's balance and adds nothing itself, however often it comes", async () => {
		const { credits, others, paid, polar } = world();
		polar.grant(ACCOUNT, 1000);
		await paid();
		await Promise.all(Array.from({ length: 5 }, () => paid()));
		expect((await credits.wallet.view(ACCOUNT)).balanceCredits).toBe(1000);
		expect(polar.balanceOf(ACCOUNT)).toBe(1000);
		expect(polar.ingestCalls).toEqual([]);
		expect(polar.refundCalls).toEqual([]);
		expect(others).toEqual([]);
	});

	test("orders of other products go to the other handlers only", async () => {
		const { others, paid, polar, refunded } = world();
		await paid("product-spark");
		await refunded("product-spark");
		expect(others).toEqual([`paid:${ORDER}`, `refunded:${ORDER}`]);
		expect(polar.readBalanceCalls).toBe(0);
	});

	test("without a pack product the webhooks stay exactly as they were", () => {
		const handlers: PolarWebhookHandlers = {};
		expect(
			creditPackWebhooksFor(
				{ polarProducts: { spark: "product-spark" } },
				handlers,
				() => null
			)
		).toBe(handlers);
	});
});

describe("a refunded credit pack", () => {
	test("loses its credits once, with repeated and parallel webhooks", async () => {
		const { credits, polar, refunded } = world();
		polar.grant(ACCOUNT, 1000);
		polar.refunds.set(ORDER, [refund()]);
		await refunded();
		await Promise.all(Array.from({ length: 5 }, () => refunded()));
		expect(polar.balanceOf(ACCOUNT)).toBe(0);
		expect((await credits.wallet.view(ACCOUNT)).balanceCredits).toBe(0);
	});

	test("spent credits are owed and block further spending", async () => {
		const { credits, polar, refunded } = world();
		polar.grant(ACCOUNT, 1000);
		polar.consumed.set(ACCOUNT, 400);
		polar.refunds.set(ORDER, [refund()]);
		await refunded();
		expect(polar.balanceOf(ACCOUNT)).toBe(-400);
		await expect(credits.wallet.reserve(ACCOUNT, 1)).rejects.toMatchObject({
			code: "credits_empty",
		});
	});

	test("a part refund takes its share, each refund its own", async () => {
		const { polar, refunded } = world();
		polar.grant(ACCOUNT, 1000);
		polar.refunds.set(ORDER, [refund({ amountCents: 250 })]);
		await refunded();
		expect(polar.balanceOf(ACCOUNT)).toBe(750);
		polar.refunds.set(ORDER, [
			refund({ amountCents: 750, id: "refund-2" }),
			refund({ amountCents: 250 }),
		]);
		await refunded();
		expect(polar.balanceOf(ACCOUNT)).toBe(0);
	});

	test("takes nothing more when Polar removed the credits itself", async () => {
		const { polar, refunded } = world();
		polar.refunds.set(ORDER, [refund({ creditsRevoked: true })]);
		await refunded();
		expect(polar.ingestCalls).toEqual([]);
		expect(polar.refundCalls).toEqual([]);
	});

	test("a part refund and then Polar's removal take the pack once", async () => {
		const { polar, refunded } = world();
		const part = refund({ amountCents: 250 });
		polar.grant(ACCOUNT, 1000);
		polar.refunds.set(ORDER, [part]);
		await refunded();
		// Polar removes the whole pack with the second refund.
		polar.grant(ACCOUNT, -1000);
		polar.refunds.set(ORDER, [
			refund({ amountCents: 750, creditsRevoked: true, id: "refund-2" }),
			part,
		]);
		await refunded();
		await refunded();
		expect(polar.balanceOf(ACCOUNT)).toBe(0);
	});

	test("a failure is thrown, so Polar sends the webhook again", async () => {
		const { polar, refunded } = world();
		polar.grant(ACCOUNT, 1000);
		polar.refunds.set(ORDER, [refund()]);
		polar.failWith = polarError(503);
		await expect(refunded()).rejects.toThrow();
		polar.failWith = null;
		await refunded();
		expect(polar.balanceOf(ACCOUNT)).toBe(0);
	});

	test("without a Polar connection it throws too", async () => {
		const { refunded } = world({ polar: null });
		await expect(refunded()).rejects.toThrow("no Polar connection");
	});

	test("a refund that has not succeeded changes nothing", async () => {
		const { polar, refunded } = world();
		polar.grant(ACCOUNT, 1000);
		await refunded();
		expect(polar.balanceOf(ACCOUNT)).toBe(1000);
	});

	test("rounds the share up and never takes more than the pack", () => {
		const pack = { credits: 1000, netCents: 900 };
		expect(refundedCredits(pack, 1)).toBe(2);
		expect(refundedCredits(pack, 900)).toBe(1000);
		expect(refundedCredits(pack, 5000)).toBe(1000);
		expect(refundedCredits({ credits: 1000, netCents: 0 }, 0)).toBe(1000);
	});
});
