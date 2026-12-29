import { describe, expect, it } from "bun:test";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { GameServerPlanStorage } from "@alchemy/db/models/game-server-plan-storage";

import type { PlanStorageSubscription } from "../src/billing/plan-storage-polar";
import {
	PlanStorageWebhooks,
	planStorageServerOf,
	withPlanStorageWebhooks,
} from "../src/billing/plan-storage-webhooks";
import { NOW, PERIOD_END } from "./helpers/plan-addons-fakes";
import {
	FakeStorageStore,
	fakeMachine,
	fakeStoragePayments,
	paidStorage,
	SUB,
	storageServer,
} from "./helpers/plan-storage-fakes";

const SERVER_ID = "507f1f77bcf86cd799439011";
const META = { planAddon: "plan-storage", serverId: SERVER_ID };

function setup(
	options: {
		live?: Partial<PlanStorageSubscription>;
		record?: Partial<GameServerPlanStorage>;
		server?: GameServerDoc | null;
	} = {}
) {
	const { server = storageServer() } = options;
	const storage = new FakeStorageStore(options.record);
	const polar = fakeStoragePayments(options.live);
	const machine = fakeMachine();
	const delegated: string[] = [];
	const notes: string[] = [];
	const mark = (name: string) => () => {
		delegated.push(name);
		return Promise.resolve();
	};
	const handlers = withPlanStorageWebhooks(
		{
			onOrderPaid: mark("order"),
			onOrderRefunded: mark("refund"),
			onSubscriptionActive: mark("active"),
			onSubscriptionCanceled: mark("canceled"),
			onSubscriptionRevoked: mark("revoked"),
			onSubscriptionUpdated: mark("updated"),
		} as never,
		new PlanStorageWebhooks({
			logActivity: ({ message }) => {
				notes.push(message);
				return Promise.resolve();
			},
			now: () => NOW,
			payments: polar.payments,
			queue: machine.queue as never,
			records: storage,
			store: {
				...machine.store,
				findById: () => Promise.resolve(server),
			} as never,
		})
	);
	const paid = (id = SUB, orderId = "ord_1") =>
		handlers.onOrderPaid?.({
			data: {
				id: orderId,
				metadata: META,
				subscription: { metadata: META },
				subscriptionId: id,
			},
		} as never);
	const subscription = { data: { id: SUB, metadata: META } } as never;
	return {
		...machine,
		delegated,
		handlers,
		notes,
		paid,
		polar,
		storage,
		subscription,
	};
}

describe("extra storage webhooks", () => {
	it("recognises its own payments only", () => {
		expect(planStorageServerOf(META)).toBe(SERVER_ID);
		expect(planStorageServerOf({}, META)).toBe(SERVER_ID);
		expect(planStorageServerOf({ planAddon: "plan-storage" })).toBe("");
		expect(planStorageServerOf({ planAddon: "extra-memory" })).toBeNull();
		expect(planStorageServerOf(null, undefined)).toBeNull();
	});

	it("passes every other payment on", async () => {
		const { delegated, handlers, polar } = setup();
		const other = { data: { id: "sub_plan", metadata: {} } } as never;
		await handlers.onOrderPaid?.(other);
		await handlers.onOrderRefunded?.(other);
		await handlers.onSubscriptionActive?.(other);
		await handlers.onSubscriptionCanceled?.(other);
		await handlers.onSubscriptionRevoked?.(other);
		await handlers.onSubscriptionUpdated?.(other);
		expect(delegated).toEqual([
			"order",
			"refund",
			"active",
			"canceled",
			"revoked",
			"updated",
		]);
		expect(polar.calls).toEqual([]);
	});

	it("adds the GB of a paid checkout once, however often it is sent", async () => {
		const { delegated, jobs, notes, paid, storage } = setup({
			live: { seats: 20 },
			record: { checkoutId: "co_1", pendingGb: 20 },
		});
		await paid();
		expect(storage.record).toMatchObject({
			checkoutId: null,
			diskGb: 0,
			gb: 20,
			pendingGb: 0,
			periodEnd: PERIOD_END,
			subscriptionId: SUB,
		});
		await paid();
		expect(jobs).toEqual(["hibernate", "wake"]);
		expect(notes).toEqual(["Extra storage paid: 20 GB"]);
		expect(delegated).toEqual([]);
	});

	it("adds nothing for a subscription event without a paid order", async () => {
		const first = setup({ live: { seats: 20 }, record: { pendingGb: 20 } });
		await first.handlers.onSubscriptionActive?.(first.subscription);
		expect(first.storage.record.gb).toBe(0);
		expect(first.jobs).toEqual([]);
		const raised = setup({ live: { seats: 50 }, record: paidStorage(20) });
		await raised.handlers.onSubscriptionUpdated?.(raised.subscription);
		expect(raised.storage.record.gb).toBe(20);
		expect(raised.jobs).toEqual([]);
	});

	it("puts the server to sleep, disk kept, when the payment fails", async () => {
		const { handlers, jobs, storage, subscription, updates } = setup({
			live: { seats: 20, status: "past_due" },
			record: paidStorage(20),
		});
		await handlers.onSubscriptionUpdated?.(subscription);
		expect(storage.record).toMatchObject({
			diskGb: 20,
			gb: 20,
			lapsedAt: NOW,
			stoppedAt: NOW,
		});
		expect(updates[0]?.desiredState).toBe("hibernated");
		await handlers.onSubscriptionUpdated?.(subscription);
		expect(jobs).toEqual(["hibernate"]);
	});

	it("wakes the server it stopped once the payment is made good", async () => {
		const { handlers, jobs, storage, subscription } = setup({
			live: { seats: 20 },
			record: paidStorage(20, { lapsedAt: NOW, stoppedAt: NOW }),
			server: storageServer({ status: "hibernated" }),
		});
		await handlers.onSubscriptionUpdated?.(subscription);
		expect(storage.record.lapsedAt).toBeNull();
		expect(storage.record.stoppedAt).toBeNull();
		expect(jobs).toEqual(["wake"]);
	});

	it("keeps the disk when the subscription ended or was reduced", async () => {
		const ended = setup({
			live: { seats: 20, status: "canceled" },
			record: paidStorage(20),
		});
		await ended.handlers.onSubscriptionRevoked?.(ended.subscription);
		expect(ended.storage.record).toMatchObject({
			diskGb: 20,
			gb: 0,
			lapsedAt: NOW,
			subscriptionId: null,
		});
		expect(ended.jobs).toEqual(["hibernate"]);
		const reduced = setup({ live: { seats: 10 }, record: paidStorage(20) });
		await reduced.handlers.onSubscriptionUpdated?.(reduced.subscription);
		expect(reduced.storage.record).toMatchObject({ diskGb: 20, gb: 10 });
		expect(reduced.jobs).toEqual(["hibernate"]);
	});

	it("goes on as before when it is only set to end", async () => {
		const { handlers, jobs, storage, subscription } = setup({
			live: { ending: true, seats: 20 },
			record: paidStorage(20),
		});
		await handlers.onSubscriptionCanceled?.(subscription);
		expect(storage.record).toMatchObject({ gb: 20, lapsedAt: null });
		expect(jobs).toEqual([]);
	});

	it("gives the money back when the server is gone", async () => {
		for (const server of [null, storageServer({ desiredState: "deleted" })]) {
			const { jobs, paid, polar, storage } = setup({
				live: { seats: 20 },
				server,
			});
			await paid();
			expect(polar.calls).toEqual([["giveBack", "ord_1", SUB]]);
			expect(storage.record.gb).toBe(0);
			expect(jobs).toEqual([]);
		}
	});

	it("gives a second checkout back: one server has one subscription", async () => {
		const { paid, polar, storage } = setup({
			live: { seats: 50 },
			record: paidStorage(20),
		});
		await paid("sub_second", "ord_2");
		expect(polar.calls).toEqual([["giveBack", "ord_2", "sub_second"]]);
		expect(storage.record).toMatchObject({ gb: 20, subscriptionId: SUB });
	});

	it("ends the subscription when its running period was refunded", async () => {
		const { delegated, handlers, polar } = setup({
			live: { seats: 20 },
			record: paidStorage(20),
		});
		const refund = (status: string) =>
			handlers.onOrderRefunded?.({
				data: {
					createdAt: NOW,
					id: "ord_1",
					metadata: META,
					status,
					subscription: { currentPeriodStart: NOW, metadata: META },
					subscriptionId: SUB,
				},
			} as never);
		await refund("partially_refunded");
		expect(polar.calls).toEqual([]);
		await refund("refunded");
		expect(polar.calls).toEqual([["end", SUB]]);
		expect(delegated).toEqual([]);
	});

	it("throws, so Polar retries, when the record keeps moving", async () => {
		const { paid, storage } = setup({ live: { seats: 20 } });
		storage.patch = () => Promise.resolve(false);
		let failed = false;
		try {
			await paid();
		} catch {
			failed = true;
		}
		expect(failed).toBe(true);
	});
});
