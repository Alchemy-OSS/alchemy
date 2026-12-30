import { describe, expect, test } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { Types } from "mongoose";

import {
	flagPastDueSubscription,
	flagUnpaidOrder,
	settlePaidOrder,
	settleRecoveredSubscription,
	UNPAID_ACCOUNT_MESSAGE,
} from "../src/billing/account-unpaid";
import { BillingService } from "../src/billing/service";
import { JobQueue } from "../src/provisioner/queue";
import { ServerBus } from "../src/realtime/bus";
import { ServerStore } from "../src/services/server-store";
import { memoryUnpaidInvoices } from "./helpers/unpaid-invoices";

/**
 * Security review (main d9902997): the account-level "unpaid" flag, without
 * MongoDB. It is set when a usage payment fails, cleared only when that
 * invoice is paid, and refuses every checkout of the account meanwhile.
 */

function fakePolar(status: () => string) {
	const calls: string[] = [];
	const polar = {
		checkouts: {
			create: () => {
				calls.push("checkouts.create");
				return Promise.resolve({ id: "chk_1", url: "https://polar.test/c" });
			},
			get: () => {
				calls.push("checkouts.get");
				return Promise.resolve({
					expiresAt: new Date(Date.now() + 3_600_000),
					id: "chk_open",
					status: "open",
					url: "https://polar.test/open",
				});
			},
		},
		subscriptions: {
			get: (args: { id: string }) => {
				calls.push("subscriptions.get");
				return Promise.resolve({ id: args.id, status: status() });
			},
		},
	} as unknown as PolarClient;
	return { calls, polar };
}

function makeBilling(status = "past_due") {
	const invoices = memoryUnpaidInvoices();
	const { calls, polar } = fakePolar(() => status);
	const billing = new BillingService({
		mode: "usage",
		polar,
		products: { usage: "prod_usage" },
		queue: new JobQueue(),
		store: new ServerStore(new ServerBus(), { dnsZone: null }),
		successUrl: "https://app.test/success",
		unpaidInvoices: invoices,
	});
	return { billing, calls, invoices, polar };
}

const pending = (checkoutId: string | null = null) =>
	({
		_id: new Types.ObjectId(),
		billing: { checkoutId, mode: "usage" },
		location: "hel1",
		planId: "spark",
		slug: "mc-abc",
		status: "pending_payment",
	}) as unknown as GameServerDoc;

const user = (id: string) => ({ email: `${id}@example.test`, id });

describe("account unpaid flag (security review)", () => {
	test("a flagged account gets no checkout, with a plain message", async () => {
		const { billing, calls, invoices } = makeBilling();
		await flagUnpaidOrder(invoices, {
			orderId: "ord_1",
			reason: "usage invoice not paid",
			subscriptionId: "sub_1",
			userId: "u1",
		});
		const refused = billing.createCheckout(pending(), user("u1"));
		await expect(refused).rejects.toMatchObject({
			code: "payment_required",
			message: UNPAID_ACCOUNT_MESSAGE,
		});
		expect(UNPAID_ACCOUNT_MESSAGE).toStartWith("Pay your open invoice first");
		// Not even an open checkout recorded before the invoice failed.
		await expect(
			billing.reopenCheckout(pending("chk_open"), user("u1"))
		).rejects.toMatchObject({ code: "payment_required" });
		expect(calls).toEqual([]);
	});

	test("other accounts are unaffected", async () => {
		const { billing, calls, invoices } = makeBilling();
		await flagUnpaidOrder(invoices, {
			orderId: "ord_1",
			reason: "usage invoice not paid",
			subscriptionId: "sub_1",
			userId: "u1",
		});
		const checkout = await billing.createCheckout(pending(), user("u2"));
		expect(checkout.url).toBe("https://polar.test/c");
		const reopened = await billing.reopenCheckout(
			pending("chk_open"),
			user("u2")
		);
		expect(reopened.id).toBe("chk_open");
		expect(calls).toEqual(["checkouts.create", "checkouts.get"]);
	});

	test("paying the order clears it and the checkout opens again", async () => {
		const { billing, invoices, polar } = makeBilling("active");
		await flagUnpaidOrder(invoices, {
			orderId: "ord_1",
			reason: "usage invoice not paid",
			subscriptionId: "sub_1",
			userId: "u1",
		});
		await flagUnpaidOrder(invoices, {
			orderId: "ord_2",
			reason: "usage invoice not paid",
			subscriptionId: "sub_1",
			userId: "u1",
		});
		await settlePaidOrder(
			{ invoices, polar },
			{ id: "ord_1", subscriptionId: "sub_1" }
		);
		// Another unpaid invoice still blocks.
		expect(await invoices.hasOpen("u1")).toBe(true);
		await settlePaidOrder(
			{ invoices, polar },
			{ id: "ord_2", subscriptionId: "sub_1" }
		);
		expect(await invoices.hasOpen("u1")).toBe(false);
		expect(
			(await billing.createCheckout(pending(), user("u1"))).url
		).toBeString();
	});

	test("a past-due subscription flags until Polar reports it active", async () => {
		let status = "past_due";
		const invoices = memoryUnpaidInvoices();
		const { polar } = fakePolar(() => status);
		const deps = { invoices, polar };
		const input = { reason: "past due", subscriptionId: "sub_1", userId: "u1" };
		await flagPastDueSubscription(deps, input);
		expect(await invoices.hasOpen("u1")).toBe(true);
		// A late "active" event while Polar still says past due: stays.
		await settleRecoveredSubscription(deps, "sub_1");
		expect(await invoices.hasOpen("u1")).toBe(true);
		// A paid order of another subscription changes nothing.
		await settlePaidOrder(deps, { id: "ord_9", subscriptionId: "sub_9" });
		expect(await invoices.hasOpen("u1")).toBe(true);
		status = "active";
		await settleRecoveredSubscription(deps, "sub_1");
		expect(await invoices.hasOpen("u1")).toBe(false);
	});

	test("a late past-due event of a recovered subscription does not flag", async () => {
		const invoices = memoryUnpaidInvoices();
		const { polar } = fakePolar(() => "active");
		await flagPastDueSubscription(
			{ invoices, polar },
			{ reason: "past due", subscriptionId: "sub_1", userId: "u1" }
		);
		expect(invoices.rows).toEqual([]);
	});

	test("a failed Polar lookup throws, so the event comes again (#208)", async () => {
		const invoices = memoryUnpaidInvoices();
		const polar = {
			subscriptions: { get: () => Promise.reject(new Error("down")) },
		} as unknown as PolarClient;
		await expect(
			flagPastDueSubscription(
				{ invoices, polar },
				{ reason: "past due", subscriptionId: "sub_1", userId: "u1" }
			)
		).rejects.toThrow("down");
		expect(invoices.rows).toEqual([]);
	});
});
