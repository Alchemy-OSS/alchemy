import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { UnpaidInvoice } from "@alchemy/db/models/unpaid-invoice.model";
import mongoose from "mongoose";

import { BillingService } from "../src/billing/service";
import { JobQueue } from "../src/provisioner/queue";
import { ServerBus } from "../src/realtime/bus";
import { ServerStore } from "../src/services/server-store";
import { createGameServer, createUser, type TestUser } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * Security review (main d9902997, MEDIUM) against MongoDB, through the
 * Polar webhooks: an account with an unpaid usage invoice could open a new
 * usage subscription once its suspended servers were deleted. The account
 * flag (`unpaid_invoices`) keeps it refused at join and checkout until the
 * invoice is paid; other accounts are unaffected.
 */

let mongo: TestMongo | null = null;

beforeAll(async () => {
	mongo = await startTestMongo();
	if (mongo) {
		await createDb({ DATABASE_URL: mongo.uri });
		await syncIndexes();
	}
}, 300_000);

afterAll(async () => {
	if (mongo) {
		await closeDb();
		await mongo.stop();
	}
});

const calls: string[] = [];
const PERIOD_END = new Date("2027-01-01T00:00:00Z");
let live = { cancelAtPeriodEnd: false, status: "active" };

beforeEach(async () => {
	calls.length = 0;
	live = { cancelAtPeriodEnd: false, status: "active" };
	if (mongo) {
		await Promise.all([
			GameServer.deleteMany({}),
			ProvisionJob.deleteMany({}),
			UnpaidInvoice.deleteMany({}),
			mongoose.connection.collection("user").deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);

const fakePolar = {
	checkouts: {
		create: () => {
			calls.push("checkouts.create");
			return Promise.resolve({ id: "chk_n", url: "https://polar.test/chk_n" });
		},
	},
	subscriptions: {
		get: (args: { id: string }) => {
			calls.push("subscriptions.get");
			return Promise.resolve({
				...live,
				currentPeriodEnd: PERIOD_END,
				customerId: "cus_1",
				id: args.id,
				productId: "prod_usage",
			});
		},
		revoke: () => {
			calls.push("subscriptions.revoke");
			return Promise.resolve({});
		},
		update: () => {
			calls.push("subscriptions.update");
			return Promise.resolve({});
		},
	},
} as unknown as PolarClient;

function makeBilling() {
	const billing = new BillingService({
		mode: "usage",
		polar: fakePolar,
		products: { usage: "prod_usage" },
		queue: new JobQueue(),
		store: new ServerStore(new ServerBus(), { dnsZone: null }),
		successUrl: "https://app.test/success",
	});
	return { billing, handlers: billing.webhookHandlers() };
}

/** A usage server bound to `subscriptionId`. */
function usageServer(userId: string, subscriptionId = "sub_u") {
	return createGameServer(userId, {
		billing: {
			currentPeriodEnd: PERIOD_END,
			mode: "usage",
			polarCustomerId: "cus_1",
			subscriptionId,
		},
	});
}

/** A new usage server waiting for payment. */
function pendingServer(userId: string) {
	return createGameServer(userId, {
		billing: { mode: "usage" },
		status: "pending_payment",
	});
}

/** The owner deletes every server (the suspension goes with them). */
async function deleteAll(userId: string): Promise<void> {
	await GameServer.updateMany(
		{ userId },
		{ $set: { status: "deleted", suspendedAt: null } }
	).exec();
	// Its last server gone, the subscription ends at the period end.
	live = { ...live, cancelAtPeriodEnd: true };
}

async function expectRefused(
	billing: BillingService,
	owner: TestUser
): Promise<void> {
	const next = await pendingServer(owner.id);
	await expect(billing.joinUsageAccount(next)).rejects.toMatchObject({
		code: "payment_required",
	});
	await expect(
		billing.createCheckout(next, { email: owner.email, id: owner.id })
	).rejects.toMatchObject({ code: "payment_required" });
	expect(calls).not.toContain("checkouts.create");
}

const pastDue = (subscriptionId = "sub_u") =>
	({ data: { id: subscriptionId, metadata: {}, status: "past_due" } }) as never;

const activeAgain = (owner: TestUser) =>
	({
		data: {
			checkoutId: null,
			currentPeriodEnd: PERIOD_END,
			customer: { externalId: owner.id },
			customerId: "cus_1",
			id: "sub_u",
			metadata: {},
			productId: "prod_usage",
			status: "active",
		},
	}) as never;

describe("account unpaid flag (Mongo, security review)", () => {
	itMongo(
		"a past-due account is refused at join and checkout after deleting its servers",
		async () => {
			const { billing, handlers } = makeBilling();
			const owner = await createUser("pastdue");
			const first = await usageServer(owner.id);
			live = { ...live, status: "past_due" };
			await handlers.onSubscriptionUpdated?.(pastDue());
			expect(
				(await GameServer.findById(first._id).lean())?.suspendedAt
			).toBeInstanceOf(Date);
			await deleteAll(owner.id);
			await expectRefused(billing, owner);
		}
	);

	itMongo(
		"paying the invoice clears the flag and the account joins again",
		async () => {
			const { billing, handlers } = makeBilling();
			const owner = await createUser("pays");
			await usageServer(owner.id);
			live = { ...live, status: "past_due" };
			await handlers.onSubscriptionUpdated?.(pastDue());
			await deleteAll(owner.id);
			// A late "active" event while Polar still says past due: refused.
			await handlers.onSubscriptionUpdated?.(activeAgain(owner));
			await expectRefused(billing, owner);
			// The customer pays: Polar reports the subscription active again.
			live = { ...live, status: "active" };
			await handlers.onSubscriptionUpdated?.(activeAgain(owner));
			expect(
				await UnpaidInvoice.countDocuments({ paidAt: null, userId: owner.id })
			).toBe(0);
			const next = await pendingServer(owner.id);
			expect(await billing.joinUsageAccount(next)).toBe(true);
			expect((await GameServer.findById(next._id).lean())?.status).toBe(
				"queued"
			);
		}
	);

	itMongo(
		"a voided usage invoice blocks until that order is paid",
		async () => {
			const { billing, handlers } = makeBilling();
			const owner = await createUser("void");
			await usageServer(owner.id);
			await handlers.onOrderUpdated?.({
				data: {
					customer: { externalId: owner.id },
					id: "ord_1",
					paid: false,
					status: "void",
					subscription: { metadata: {} },
					subscriptionId: "sub_u",
				},
			} as never);
			await deleteAll(owner.id);
			await expectRefused(billing, owner);
			await handlers.onOrderPaid?.({
				data: {
					checkoutId: null,
					customer: { externalId: owner.id },
					customerId: "cus_1",
					id: "ord_1",
					metadata: {},
					productId: "prod_usage",
					subscription: { currentPeriodEnd: PERIOD_END, metadata: {} },
					subscriptionId: "sub_u",
				},
			} as never);
			const next = await pendingServer(owner.id);
			const checkout = await billing.createCheckout(next, {
				email: owner.email,
				id: owner.id,
			});
			expect(checkout.url).toBe("https://polar.test/chk_n");
		}
	);

	itMongo(
		"#241: an active event does not start servers while a voided invoice is open",
		async () => {
			const { handlers } = makeBilling();
			const owner = await createUser("void-active");
			const server = await usageServer(owner.id);
			const suspendedAt = async () =>
				(await GameServer.findById(server._id).lean())?.suspendedAt;
			await handlers.onOrderUpdated?.({
				data: {
					customer: { externalId: owner.id },
					id: "ord_1",
					paid: false,
					status: "void",
					subscription: { metadata: {} },
					subscriptionId: "sub_u",
				},
			} as never);
			expect(await suspendedAt()).toBeInstanceOf(Date);
			// Polar keeps the subscription active after it voided the invoice.
			await handlers.onSubscriptionUpdated?.(activeAgain(owner));
			await handlers.onSubscriptionActive?.(activeAgain(owner));
			expect(await suspendedAt()).toBeInstanceOf(Date);
			expect(await ProvisionJob.countDocuments({ action: "wake" })).toBe(0);
			// Paying that invoice starts the server again.
			await handlers.onOrderPaid?.({
				data: {
					checkoutId: null,
					customer: { externalId: owner.id },
					customerId: "cus_1",
					id: "ord_1",
					metadata: {},
					productId: "prod_usage",
					subscription: { currentPeriodEnd: PERIOD_END, metadata: {} },
					subscriptionId: "sub_u",
				},
			} as never);
			expect(await suspendedAt()).toBeNull();
			expect(await ProvisionJob.countDocuments({ action: "wake" })).toBe(1);
		}
	);

	itMongo("#241: a recovered past-due payment starts servers", async () => {
		const { handlers } = makeBilling();
		const owner = await createUser("recovers");
		const server = await usageServer(owner.id);
		live = { ...live, status: "past_due" };
		await handlers.onSubscriptionUpdated?.(pastDue());
		live = { ...live, status: "active" };
		await handlers.onSubscriptionUpdated?.(activeAgain(owner));
		expect(
			(await GameServer.findById(server._id).lean())?.suspendedAt
		).toBeNull();
	});

	itMongo("other accounts join and check out as before", async () => {
		const { billing, handlers } = makeBilling();
		const unpaid = await createUser("debtor");
		await usageServer(unpaid.id);
		live = { ...live, status: "past_due" };
		await handlers.onSubscriptionUpdated?.(pastDue());
		live = { ...live, status: "active" };
		const owner = await createUser("normal");
		await usageServer(owner.id, "sub_other");
		const joined = await pendingServer(owner.id);
		expect(await billing.joinUsageAccount(joined)).toBe(true);
		const fresh = await createUser("fresh");
		const first = await pendingServer(fresh.id);
		expect(await billing.joinUsageAccount(first)).toBe(false);
		const checkout = await billing.createCheckout(first, {
			email: fresh.email,
			id: fresh.id,
		});
		expect(checkout.url).toBe("https://polar.test/chk_n");
		expect(
			await UnpaidInvoice.countDocuments({ paidAt: null, userId: unpaid.id })
		).toBe(1);
	});
});
