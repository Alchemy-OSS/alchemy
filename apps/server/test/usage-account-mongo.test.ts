import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import mongoose from "mongoose";

import { BillingService } from "../src/billing/service";
import { JobQueue } from "../src/provisioner/queue";
import { ServerBus } from "../src/realtime/bus";
import { ServerStore } from "../src/services/server-store";
import { createGameServer, createUser } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * Money review #4 and #12 against MongoDB: usage billing has one Polar
 * subscription per account. Later servers join it, a lapse suspends and a
 * payment lifts every server on it, and a delete only ends it with the
 * last server (at the period end, so the final usage is invoiced).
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

const calls: { args: unknown; method: string }[] = [];
const PERIOD_END = new Date("2027-01-01T00:00:00Z");
let live = {
	cancelAtPeriodEnd: false,
	productId: "prod_usage",
	status: "active",
};

beforeEach(async () => {
	calls.length = 0;
	live = {
		cancelAtPeriodEnd: false,
		productId: "prod_usage",
		status: "active",
	};
	if (mongo) {
		await Promise.all([
			GameServer.deleteMany({}),
			ProvisionJob.deleteMany({}),
			mongoose.connection.collection("user").deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);

const fakePolar = {
	checkouts: {
		create: (args: unknown) => {
			calls.push({ args, method: "checkouts.create" });
			return Promise.resolve({ id: "chk_2", url: "https://polar.test/chk_2" });
		},
	},
	subscriptions: {
		get: (args: { id: string }) => {
			calls.push({ args, method: "subscriptions.get" });
			return Promise.resolve({
				...live,
				currentPeriodEnd: PERIOD_END,
				customerId: "cus_1",
				id: args.id,
			});
		},
		revoke: (args: unknown) => {
			calls.push({ args, method: "subscriptions.revoke" });
			return Promise.resolve({});
		},
		update: (args: unknown) => {
			calls.push({ args, method: "subscriptions.update" });
			return Promise.resolve({});
		},
	},
} as unknown as PolarClient;

function makeBilling() {
	const store = new ServerStore(new ServerBus(), { dnsZone: null });
	const billing = new BillingService({
		mode: "usage",
		polar: fakePolar,
		products: { ember: "prod_ember", usage: "prod_usage" },
		queue: new JobQueue(),
		store,
		successUrl: "https://app.test/success",
	});
	return { billing, handlers: billing.webhookHandlers() };
}

/** A usage server bound to the account subscription `sub_u`. */
function boundServer(userId: string, fields: Record<string, unknown> = {}) {
	return createGameServer(userId, {
		billing: {
			currentPeriodEnd: PERIOD_END,
			mode: "usage",
			polarCustomerId: "cus_1",
			subscriptionId: "sub_u",
		},
		...fields,
	});
}

const methods = () => calls.map((call) => call.method);

describe("one usage subscription per account (Mongo)", () => {
	itMongo(
		"a second server joins the live subscription, no checkout",
		async () => {
			const { billing } = makeBilling();
			const owner = await createUser("join");
			await boundServer(owner.id);
			const second = await createGameServer(owner.id, {
				billing: { mode: "usage" },
				status: "pending_payment",
			});
			expect(await billing.joinUsageAccount(second)).toBe(true);
			const fresh = await GameServer.findById(second._id).lean();
			expect(fresh?.status).toBe("queued");
			expect(fresh?.billing.subscriptionId).toBe("sub_u");
			expect(
				await ProvisionJob.countDocuments({
					action: "deploy",
					serverId: second._id,
				})
			).toBe(1);
			expect(methods()).not.toContain("checkouts.create");
		}
	);

	itMongo(
		"a subscription ending with its last server is renewed and joined",
		async () => {
			const { billing } = makeBilling();
			const owner = await createUser("renew");
			await boundServer(owner.id, { status: "deleted" });
			live = { ...live, cancelAtPeriodEnd: true };
			const next = await createGameServer(owner.id, {
				billing: { mode: "usage" },
				status: "pending_payment",
			});
			expect(await billing.joinUsageAccount(next)).toBe(true);
			expect(
				calls.find((c) => c.method === "subscriptions.update")?.args
			).toEqual({
				id: "sub_u",
				subscriptionUpdate: { cancelAtPeriodEnd: false },
			});
		}
	);

	itMongo("an account with a suspended server cannot add one", async () => {
		const { billing } = makeBilling();
		const owner = await createUser("unpaid");
		await boundServer(owner.id, {
			status: "suspended",
			suspendedAt: new Date(),
		});
		const next = await createGameServer(owner.id, {
			billing: { mode: "usage" },
			status: "pending_payment",
		});
		await expect(billing.joinUsageAccount(next)).rejects.toMatchObject({
			code: "payment_required",
		});
	});

	itMongo("a per-plan subscription from before is not joined", async () => {
		const { billing } = makeBilling();
		const owner = await createUser("legacy");
		await boundServer(owner.id);
		live = { ...live, productId: "prod_ember" };
		const next = await createGameServer(owner.id, {
			billing: { mode: "usage" },
			status: "pending_payment",
		});
		expect(await billing.joinUsageAccount(next)).toBe(false);
		expect((await GameServer.findById(next._id).lean())?.status).toBe(
			"pending_payment"
		);
	});

	itMongo("a second checkout waits for the first one", async () => {
		const { billing } = makeBilling();
		const owner = await createUser("twice");
		await createGameServer(owner.id, {
			billing: { mode: "usage" },
			status: "pending_payment",
		});
		const next = await createGameServer(owner.id, {
			billing: { mode: "usage" },
			status: "pending_payment",
		});
		await expect(billing.joinUsageAccount(next)).rejects.toMatchObject({
			code: "payment_pending",
		});
	});

	itMongo(
		"Security LOW 3: a new server waits for an open usage handover checkout too",
		async () => {
			const { billing } = makeBilling();
			const giver = await createUser("giver");
			const taker = await createUser("taker");
			// A usage server offered to `taker`, whose checkout is open.
			const offered = await boundServer(giver.id, { status: "hibernated" });
			await GameServer.updateOne(
				{ _id: offered._id },
				{
					$set: {
						ownershipTransfer: {
							checkoutId: "chk_t",
							checkoutUrl: "https://polar.test/chk_t",
							expiresAt: new Date(Date.now() + 3_600_000),
							id: "t-1",
							payment: "usage",
							planId: offered.planId,
							startedAt: new Date(),
							status: "awaiting_payment",
							toUserId: taker.id,
						},
					},
				}
			).exec();
			const next = await createGameServer(taker.id, {
				billing: { mode: "usage" },
				status: "pending_payment",
			});
			await expect(billing.joinUsageAccount(next)).rejects.toMatchObject({
				code: "payment_pending",
			});
			// Once that handover is gone, the new server gets its own checkout.
			await GameServer.updateOne(
				{ _id: offered._id },
				{ $set: { ownershipTransfer: null } }
			).exec();
			expect(await billing.joinUsageAccount(next)).toBe(false);
		}
	);

	itMongo("a lapse suspends every server on the subscription", async () => {
		const { handlers } = makeBilling();
		const owner = await createUser("lapse");
		const first = await boundServer(owner.id);
		const second = await boundServer(owner.id, { status: "hibernated" });
		// #64: Polar confirms the lapse (a stale one is skipped).
		live = { ...live, status: "past_due" };
		await handlers.onSubscriptionUpdated?.({
			data: { id: "sub_u", metadata: {}, status: "past_due" },
		} as never);
		for (const server of [first, second]) {
			const fresh = await GameServer.findById(server._id).lean();
			expect(fresh?.suspendedAt).toBeInstanceOf(Date);
			expect(fresh?.billing.unpaidSince).toBeInstanceOf(Date);
		}
	});

	itMongo("a voided usage invoice suspends them too", async () => {
		const { handlers } = makeBilling();
		const owner = await createUser("void");
		const first = await boundServer(owner.id);
		const second = await boundServer(owner.id);
		await handlers.onOrderUpdated?.({
			data: {
				paid: false,
				status: "void",
				subscription: { metadata: {} },
				subscriptionId: "sub_u",
			},
		} as never);
		const suspended = await GameServer.countDocuments({
			_id: { $in: [first._id, second._id] },
			suspendedAt: { $ne: null },
		});
		expect(suspended).toBe(2);
	});

	itMongo(
		"a payment lifts every suspended server and stops the clock",
		async () => {
			const { handlers } = makeBilling();
			const owner = await createUser("paid");
			const suspended = {
				billing: {
					mode: "usage",
					subscriptionId: "sub_u",
					unpaidSince: new Date("2026-11-20T00:00:00Z"),
				},
				status: "suspended",
				suspendedAt: new Date("2026-11-20T00:00:00Z"),
			};
			const first = await createGameServer(owner.id, suspended);
			const second = await createGameServer(owner.id, suspended);
			await handlers.onSubscriptionUpdated?.({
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
			} as never);
			for (const server of [first, second]) {
				const fresh = await GameServer.findById(server._id).lean();
				expect(fresh?.suspendedAt).toBeNull();
				expect(fresh?.status).toBe("hibernated");
				expect(fresh?.billing.unpaidSince).toBeNull();
			}
		}
	);

	itMongo(
		"a delete keeps the subscription until the last server goes",
		async () => {
			const { billing } = makeBilling();
			const owner = await createUser("delete");
			const first = await boundServer(owner.id);
			const second = await boundServer(owner.id);
			await billing.cancel(first);
			expect(methods()).toEqual([]);
			await GameServer.updateOne({ _id: first._id }, { status: "deleted" });
			await billing.cancel(second);
			expect(methods()).not.toContain("subscriptions.revoke");
			expect(
				calls.find((c) => c.method === "subscriptions.update")?.args
			).toEqual({
				id: "sub_u",
				subscriptionUpdate: { cancelAtPeriodEnd: true },
			});
		}
	);

	itMongo(
		"a renewal of a deleted server's subscription is not revoked",
		async () => {
			const { handlers } = makeBilling();
			const owner = await createUser("renewal");
			await boundServer(owner.id, { status: "deleted" });
			await handlers.onOrderPaid?.({
				data: {
					checkoutId: null,
					customer: { externalId: owner.id },
					customerId: "cus_1",
					metadata: {},
					productId: "prod_usage",
					subscription: { currentPeriodEnd: PERIOD_END, metadata: {} },
					subscriptionId: "sub_u",
				},
			} as never);
			expect(methods()).not.toContain("subscriptions.revoke");
		}
	);
});
