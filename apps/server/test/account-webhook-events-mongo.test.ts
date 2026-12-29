import { beforeEach, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { NotificationChannel } from "@alchemy/db/models/notification-channel.model";
import { NotificationOutbox } from "@alchemy/db/models/notification-outbox.model";
import { PendingRevoke } from "@alchemy/db/models/pending-revoke.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { UnpaidInvoice } from "@alchemy/db/models/unpaid-invoice.model";

import type { ProvisionDriver } from "../src/provisioner/drivers/types";
import { ProvisionerWorker } from "../src/provisioner/worker";
import {
	type Hit,
	signedWith,
	tomorrow,
	waitingEvents,
	webhookWorld,
} from "./helpers/account-webhook-world";
import { createGameServer, createUser } from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	CHECKOUT,
	operator,
	PARTNER_PATH,
	PERIOD_END,
	partnerWorld,
} from "./helpers/partner-world";
import {
	billedApp,
	PERIOD_START,
	paid,
	paidOrder,
	polarState,
	resetPolar,
	type TestApp,
} from "./helpers/unpaid-plan-world";

/**
 * Issue #107: a server's whole life reaches the owner's account webhook,
 * each event once, also when Polar or a job says it twice. The app that
 * bills and the one that delivers share the database, like two processes.
 */

const itMongo = registerMongoSuite({
	collections: ["user", "apikey"],
	models: [
		ActivityLog,
		GameServer,
		NotificationChannel,
		NotificationOutbox,
		PendingRevoke,
		ProvisionJob,
		UnpaidInvoice,
	],
});

beforeEach(resetPolar);

const eventsOf = (hits: readonly Hit[]) => hits.map(({ body }) => body.event);

/** Every hit is signed, its headers repeat the body and no id comes twice. */
async function expectValid(hits: readonly Hit[], secret: string) {
	for (const hit of hits) {
		expect(await signedWith(hit, secret)).toBe(true);
		expect(hit.deliveryId).toBe(hit.body.id);
		expect(hit.event).toBe(hit.body.event);
		expect(hit.body.test).toBe(false);
	}
	expect(new Set(hits.map(({ body }) => body.id)).size).toBe(hits.length);
}

/** Polar sends the same webhook again whenever it is unsure. */
async function twice(send: () => unknown) {
	await send();
	await send();
}

/** Run the destroy job of a deleted server as the worker does. */
async function runDestroy({ deps }: TestApp) {
	const worker = new ProvisionerWorker({
		bus: deps.bus,
		driver: {
			name: "local",
			run: () => Promise.resolve({ outputs: {} }),
		} as ProvisionDriver,
		hub: {
			call: () => Promise.resolve({}),
			disconnect: () => undefined,
			isConnected: () => false,
			waitForConnection: () => Promise.resolve(false),
		} as never,
		queue: deps.queue,
		store: deps.store,
	});
	const job = await deps.queue.claimNext(worker.workerId);
	if (job?.action !== "destroy") {
		throw new Error("the destroy job is not next");
	}
	await worker.runJob(job, new AbortController().signal);
}

describe("a server bought through a partner checkout", () => {
	itMongo("reports its whole life with the shop's reference", async () => {
		const shop = partnerWorld();
		const hook = webhookWorld();
		const ops = await operator();
		const secret = await hook.secretOf(ops);
		const { key } = await shop.key(ops);

		const made = await shop.call(key, "POST", PARTNER_PATH, CHECKOUT);
		expect(made.status).toBe(201);
		const id = made.body.server?.id ?? "";
		await hook.drain();

		await twice(() => shop.pay(id));
		await hook.drain();

		await twice(() =>
			new FakeAgent(shop.t.deps.hub, id, { buildId: "new" }).connect()
		);
		await hook.drain();

		await twice(() =>
			shop.pay(id, {
				billingReason: "subscription_cycle",
				createdAt: PERIOD_START,
				id: "ord_2",
			})
		);
		await hook.drain();

		await twice(() =>
			shop.t.deps.billing.webhookHandlers().onSubscriptionCanceled?.({
				data: {
					cancelAtPeriodEnd: true,
					currentPeriodEnd: PERIOD_END,
					id: "sub_1",
				},
			} as never)
		);
		await hook.drain();

		await twice(() => shop.t.request(ops, "DELETE", `/api/servers/${id}`));
		await runDestroy(shop.t);
		await hook.drain();

		expect(eventsOf(hook.hits)).toEqual([
			"server.created",
			"billing.paid",
			"server.deployed",
			"billing.renewed",
			"billing.canceled",
			"server.deleted",
		]);
		for (const { body } of hook.hits) {
			expect(body.server).toEqual({ externalRef: "order-42", id });
		}
		await expectValid(hook.hits, secret);
		expect(await waitingEvents(id)).toEqual([]);
	});
});

describe("a server whose payment fails", () => {
	const pastDue = (serverId: string) =>
		({
			data: { id: "sub_1", metadata: { serverId }, status: "past_due" },
		}) as never;

	const setup = async () => {
		const hook = webhookWorld();
		const t = billedApp();
		const owner = await createUser("owner");
		const secret = await hook.secretOf(owner);
		const server = await createGameServer(owner.id, paid());
		return {
			handlers: t.deps.billing.webhookHandlers(),
			hook,
			id: server._id.toString(),
			secret,
			server,
			t,
		};
	};

	itMongo("reports the lapse, payment, refund and end", async () => {
		const { handlers, hook, id, secret, server } = await setup();
		/** Deliver what is new. Events of one update have no fixed order. */
		const news = async () => {
			const seen = hook.hits.length;
			await hook.drain();
			return eventsOf(hook.hits.slice(seen)).sort();
		};

		polarState.subscriptionStatus = "past_due";
		await twice(() => handlers.onSubscriptionUpdated?.(pastDue(id)));
		expect(await news()).toEqual(["billing.past_due", "server.suspended"]);

		polarState.subscriptionStatus = "active";
		await twice(() => handlers.onOrderPaid?.(paidOrder(server, "sub_1")));
		expect(await news()).toEqual(["billing.paid"]);

		await twice(() =>
			handlers.onOrderRefunded?.({
				data: {
					createdAt: PERIOD_START,
					id: "ord_1",
					status: "refunded",
					subscription: { currentPeriodStart: PERIOD_START },
					subscriptionId: "sub_1",
				},
			} as never)
		);
		expect(await news()).toEqual(["billing.refunded", "server.suspended"]);

		await twice(() =>
			handlers.onSubscriptionRevoked?.({
				data: { id: "sub_1", metadata: {} },
			} as never)
		);
		expect(await news()).toEqual(["billing.canceled"]);
		await expectValid(hook.hits, secret);
	});

	itMongo("a suspension taken back is reported once it holds", async () => {
		const { handlers, hook, id, t } = await setup();
		const { queue } = t.deps;
		const enqueue = queue.enqueue.bind(queue);
		polarState.subscriptionStatus = "past_due";

		queue.enqueue = () => Promise.reject(new Error("queue down"));
		await expect(
			(async () => {
				await handlers.onSubscriptionUpdated?.(pastDue(id));
			})()
		).rejects.toThrow("queue down");
		expect(await waitingEvents(id)).toEqual([]);

		queue.enqueue = enqueue;
		await handlers.onSubscriptionUpdated?.(pastDue(id));
		await hook.drain();
		expect(eventsOf(hook.hits).sort()).toEqual([
			"billing.past_due",
			"server.suspended",
		]);
	});
});

describe("one delivery per event", () => {
	itMongo("after a crash between queueing it and clearing it", async () => {
		const hook = webhookWorld();
		const owner = await createUser("owner");
		await hook.set(owner);
		const id = await hook.deleteServer(owner);
		const accountEvents = await waitingEvents(id);
		expect(accountEvents).toHaveLength(1);
		await hook.drain();
		// The server still has the event, as if the process had stopped there.
		await GameServer.updateOne({ _id: id }, { $set: { accountEvents } }).exec();
		await hook.drain();
		expect(eventsOf(hook.hits)).toEqual(["server.deleted"]);
		expect(await waitingEvents(id)).toEqual([]);
	});

	itMongo("with two processes delivering at the same time", async () => {
		const hook = webhookWorld();
		const owner = await createUser("owner");
		const secret = await hook.secretOf(owner);
		const ids = [
			await hook.deleteServer(owner),
			await hook.deleteServer(owner),
			await hook.deleteServer(owner),
		];
		const other = hook.notifierOf("other");
		const now = tomorrow();
		await Promise.all([hook.notifier.deliverDue(now), other.deliverDue(now)]);
		await hook.drain();
		expect(hook.hits.map(({ body }) => body.server.id).sort()).toEqual(
			ids.sort()
		);
		await expectValid(hook.hits, secret);
	});
});
