import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import { PendingRevoke } from "@alchemy/db/models/pending-revoke.model";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";

import { BillingService } from "../src/billing/service";
import { bindPayment } from "../src/billing/trial-upgrade-checkouts";
import { JobQueue } from "../src/provisioner/queue";
import { ServerBus } from "../src/realtime/bus";
import { requestServerDeletion } from "../src/services/server-delete";
import { ServerStore } from "../src/services/server-store";
import { createGameServer, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	DAY,
	type FakeOrder,
	fakePolar,
	methods,
	PRODUCTS,
	SPARK_CENTS,
} from "./helpers/transfer-polar-fakes";

/**
 * #265: a payment that arrives for a server deleted meanwhile bought
 * nothing. It is refunded once and ended; one that did pay for the server
 * is never refunded by a late event.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, PendingRevoke, PlatformLock, ProvisionJob],
});

/** A server whose payment page is open, and the billing that serves it. */
async function waiting(fields: Record<string, unknown> = {}) {
	const fake = fakePolar();
	const alerts: string[] = [];
	const bus = new ServerBus();
	const store = new ServerStore(bus, { dnsZone: null });
	const queue = new JobQueue();
	const billing = new BillingService({
		alert: (event) => {
			alerts.push(event.key);
			return Promise.resolve();
		},
		mode: "subscription",
		polar: fake.polar,
		products: PRODUCTS,
		queue,
		store,
		successUrl: "https://app.test/success",
	});
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id, {
		billing: { checkoutId: "chk_1", mode: "subscription" },
		planId: "spark",
		status: "pending_payment",
		...fields,
	});
	return {
		alerts,
		deps: { billing, bus, queue, store },
		fake,
		handlers: billing.webhookHandlers(),
		server,
	};
}

type World = Awaited<ReturnType<typeof waiting>>;

const setStatus = (server: GameServerDoc, status: GameServerDoc["status"]) =>
	GameServer.updateOne({ _id: server._id }, { $set: { status } }).exec();

/** The owner paid the open page: Polar's two events of that payment. */
function pay(w: World, order: Partial<FakeOrder> = {}) {
	const id = "ord_1";
	w.fake.state.orders.set(id, {
		checkoutId: "chk_1",
		id,
		netAmount: SPARK_CENTS,
		refundedAmount: 0,
		subscriptionId: "sub_1",
		...order,
	});
	const data = {
		checkoutId: "chk_1",
		currentPeriodEnd: new Date(Date.now() + 30 * DAY),
		customer: { externalId: w.server.userId },
		customerId: "cus_1",
		metadata: { serverId: w.server._id.toString() },
		productId: PRODUCTS.spark,
	};
	return {
		active: { data: { ...data, id: "sub_1", status: "active" } } as never,
		order: { data: { ...data, id, subscriptionId: "sub_1" } } as never,
		renewal: {
			data: { ...data, checkoutId: null, id, subscriptionId: "sub_1" },
		} as never,
	};
}

const refunds = (w: World) =>
	methods(w.fake, "refunds.create").map(({ args }) => args.amount);
const revoked = (w: World) =>
	methods(w.fake, "subscriptions.revoke").map(({ args }) => args.id);
const activity = () =>
	ActivityLog.find({ type: "billing.revoked" }).lean().exec();

describe("a payment for a server deleted meanwhile (#265)", () => {
	itMongo("is refunded once, however often its events come", async () => {
		const w = await waiting({ status: "deleted" });
		const paid = pay(w);
		await w.handlers.onOrderPaid?.(paid.order);
		await w.handlers.onSubscriptionActive?.(paid.active);
		await w.handlers.onOrderPaid?.(paid.order);
		expect(refunds(w)).toEqual([SPARK_CENTS]);
		expect(revoked(w)).toContain("sub_1");
		expect(w.alerts).toEqual([]);
		const logged = await activity();
		expect(logged).toHaveLength(1);
		expect(logged[0]?.metadata).toMatchObject({
			refundedCents: SPARK_CENTS,
			subscriptionId: "sub_1",
		});
	});

	itMongo("two events at once refund it once", async () => {
		const w = await waiting({ status: "deleting" });
		const paid = pay(w);
		await Promise.all([
			w.handlers.onOrderPaid?.(paid.order),
			w.handlers.onSubscriptionActive?.(paid.active),
		]);
		expect(refunds(w)).toEqual([SPARK_CENTS]);
	});

	itMongo("only the rest of a partly refunded order goes back", async () => {
		const w = await waiting({ status: "deleted" });
		await w.handlers.onOrderPaid?.(pay(w, { refundedAmount: 100 }).order);
		expect(refunds(w)).toEqual([SPARK_CENTS - 100]);
	});

	itMongo("a refund that fails reaches the operators once", async () => {
		const w = await waiting({ status: "deleted" });
		const { order } = pay(w);
		w.fake.state.failRefunds = true;
		for (const _ of [1, 2]) {
			// Thrown, so Polar sends the event again.
			await expect(
				Promise.resolve(w.handlers.onOrderPaid?.(order))
			).rejects.toThrow("Polar refused the refund");
		}
		expect(w.alerts).toEqual(["orphan_refund:sub_1"]);
		expect(revoked(w)).toContain("sub_1");
		w.fake.state.failRefunds = false;
		await w.handlers.onOrderPaid?.(order);
		expect(w.fake.state.orders.get("ord_1")?.refundedAmount).toBe(SPARK_CENTS);
	});

	itMongo("a revoke that fails is queued after the refund", async () => {
		const w = await waiting({ status: "deleted" });
		w.fake.state.failRevokes = true;
		await w.handlers.onOrderPaid?.(pay(w).order);
		expect(refunds(w)).toEqual([SPARK_CENTS]);
		expect(await PendingRevoke.countDocuments({ _id: "sub_1" })).toBe(1);
	});

	itMongo("does not bind when the delete comes first", async () => {
		const w = await waiting();
		// Read before the delete, written after it.
		await setStatus(w.server, "deleting");
		const input = {
			checkoutId: "chk_1",
			serverId: w.server._id.toString(),
			subscriptionId: "sub_1",
		};
		expect(await bindPayment(w.fake.polar, w.server, input)).toBe("gone");
		const stored = await GameServer.findById(w.server._id).lean();
		expect(stored?.billing.subscriptionId ?? null).toBeNull();
		expect(stored?.billing.paidSubscriptionIds ?? []).toEqual([]);
	});

	itMongo("a delete ends a payment bound after it was opened", async () => {
		const w = await waiting();
		await w.handlers.onOrderPaid?.(pay(w).order);
		// `w.server` was read before the payment.
		await requestServerDeletion(w.deps, w.server, w.server.userId);
		expect(revoked(w)).toEqual(["sub_1"]);
	});
});

describe("a payment that did pay for the deleted server (#265)", () => {
	itMongo("is not refunded, also once its binding was cleared", async () => {
		const w = await waiting();
		const paid = pay(w);
		await w.handlers.onOrderPaid?.(paid.order);
		const bound = await GameServer.findById(w.server._id).lean();
		expect(bound?.billing.subscriptionId).toBe("sub_1");
		expect(bound?.billing.paidSubscriptionIds).toEqual(["sub_1"]);
		await setStatus(w.server, "deleted");
		await w.handlers.onSubscriptionActive?.(paid.active);
		// An unpaid plan is let go before its server is deleted.
		await GameServer.updateOne(
			{ _id: w.server._id },
			{ $set: { "billing.subscriptionId": null } }
		);
		await w.handlers.onOrderPaid?.(paid.order);
		await w.handlers.onSubscriptionActive?.(paid.active);
		expect(refunds(w)).toEqual([]);
		expect(revoked(w)).toContain("sub_1");
	});

	itMongo("a renewal and an old order are ended, not refunded", async () => {
		const w = await waiting({ status: "deleted" });
		await w.handlers.onOrderPaid?.(pay(w).renewal);
		const old = pay(w, { createdAt: new Date(Date.now() - 30 * DAY) });
		await w.handlers.onOrderPaid?.(old.order);
		expect(refunds(w)).toEqual([]);
		expect(revoked(w)).toContain("sub_1");
	});

	itMongo("an order that is not paid yet is not refunded", async () => {
		const w = await waiting({ status: "deleted" });
		const paid = pay(w, { status: "pending" });
		await w.handlers.onSubscriptionActive?.(paid.active);
		expect(refunds(w)).toEqual([]);
	});
});
