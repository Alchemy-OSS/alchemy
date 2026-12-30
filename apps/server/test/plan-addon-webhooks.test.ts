import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import type { PlanAddonSubscription } from "../src/billing/plan-addon-polar";
import {
	PlanAddonWebhooks,
	planAddonOf,
	withPlanAddonWebhooks,
} from "../src/billing/plan-addon-webhooks";
import { useMemoryLeases } from "../src/lib/server-action-lock";
import {
	FakeStore,
	fakeServer,
	fakeSubscriptions,
	PERIOD_END,
} from "./helpers/plan-addons-fakes";

let restoreLeases: () => void = () => undefined;
beforeAll(() => {
	restoreLeases = useMemoryLeases();
});
afterAll(() => restoreLeases());

const META = {
	planAddon: "extra-memory",
	serverId: "507f1f77bcf86cd799439011",
};

/** A paid order of the subscription `id`. */
function order(id: string, fields: Record<string, unknown> = {}) {
	return {
		data: {
			id: `ord_${id}`,
			metadata: META,
			subscription: { metadata: META },
			subscriptionId: id,
			...fields,
		},
	} as never;
}

function event(id: string) {
	return { data: { id, metadata: META } } as never;
}

const PAID = {
	extraMemoryGb: 3,
	memoryPeriodEnd: PERIOD_END,
	memorySubscriptionId: "sub_m",
};

describe("plan add-on webhooks", () => {
	function hooks(
		store: FakeStore,
		subscriptions: Record<string, Partial<PlanAddonSubscription>> = {},
		server = fakeServer({ status: "active" })
	) {
		const jobs: string[] = [];
		const delegated: string[] = [];
		const notes: string[] = [];
		const { calls, live, payments } = fakeSubscriptions(subscriptions);
		const webhooks = new PlanAddonWebhooks({
			addons: store,
			logActivity: ({ message }) => {
				notes.push(message);
				return Promise.resolve();
			},
			payments,
			queue: {
				enqueue: (_id: string, action: string) => {
					jobs.push(action);
					return Promise.resolve({} as never);
				},
			} as never,
			store: {
				findById: () => Promise.resolve(server),
				update: () => Promise.resolve(null),
			} as never,
		});
		const mark = (name: string) => () => {
			delegated.push(name);
			return Promise.resolve();
		};
		const handlers = withPlanAddonWebhooks(
			{
				onOrderPaid: mark("order"),
				onOrderRefunded: mark("refunded"),
				onSubscriptionActive: mark("active"),
				onSubscriptionCanceled: mark("canceled"),
				onSubscriptionRevoked: mark("revoked"),
				onSubscriptionUncanceled: mark("uncanceled"),
				onSubscriptionUpdated: mark("updated"),
			} as never,
			webhooks
		);
		return { calls, delegated, handlers, jobs, live, notes };
	}

	it("recognises the add-on of the metadata", () => {
		expect(planAddonOf(META)).toBe("extra-memory");
		expect(planAddonOf({ planAddon: "extra-servers" })).toBe("extra-servers");
		expect(planAddonOf({ planAddon: "other" }, undefined)).toBeNull();
		expect(planAddonOf(null)).toBeNull();
	});

	it("applies the units of a paid checkout and restarts the stack", async () => {
		const store = new FakeStore({
			memoryCheckoutId: "co_1",
			memoryPendingGb: 3,
		});
		const { calls, delegated, handlers, jobs, notes } = hooks(store, {
			sub_m: { seats: 3 },
		});
		await handlers.onSubscriptionActive?.(event("sub_m"));
		expect(store.record).toMatchObject({
			...PAID,
			memoryCheckoutId: null,
			memoryPendingGb: 0,
		});
		expect(jobs).toEqual(["hibernate", "wake"]);
		expect(notes).toEqual(["Extra memory paid: 3 GB"]);
		expect(calls).toEqual([]);
		// The plan's own payment handling never sees it.
		expect(delegated).toEqual([]);
	});

	it("a removed add-on that waits for its last invoice stays removed", async () => {
		const store = new FakeStore({ closingSubscriptionIds: ["sub_m"] });
		const { calls, handlers, jobs, live } = hooks(store, {
			sub_m: { ending: true, seats: 1 },
		});
		await handlers.onSubscriptionUpdated?.(event("sub_m"));
		await handlers.onOrderPaid?.(order("sub_m"));
		expect(store.record.extraMemoryGb).toBe(0);
		expect(calls).toEqual([]);
		// Set to renew again: nothing uses it, so it still ends.
		live.sub_m = { ...live.sub_m, ending: false };
		await handlers.onSubscriptionUncanceled?.(event("sub_m"));
		expect(calls).toEqual([["close", "sub_m"]]);
		expect(store.record.extraMemoryGb).toBe(0);
		expect(jobs).toEqual([]);
	});

	it("gives the units the payment is for, not the ones asked for", async () => {
		const store = new FakeStore({
			memoryCheckoutId: "co_1",
			memoryPendingGb: 3,
		});
		const { handlers, live, notes } = hooks(store, { sub_m: { seats: 1 } });
		await handlers.onOrderPaid?.(order("sub_m"));
		expect(store.record.extraMemoryGb).toBe(1);
		live.sub_m = { seats: 2 };
		await handlers.onSubscriptionUpdated?.(event("sub_m"));
		expect(store.record.extraMemoryGb).toBe(2);
		live.sub_m = { seats: 1 };
		await handlers.onSubscriptionUpdated?.(event("sub_m"));
		expect(store.record.extraMemoryGb).toBe(1);
		expect(notes).toEqual([
			"Extra memory paid: 1 GB",
			"Extra memory paid: 2 GB",
			"Extra memory lowered to 1 GB",
		]);
	});

	it("refunds a payment that does not fit the server", async () => {
		// Another plan's product, a retired one, and more than the plan takes.
		for (const live of [
			{ productId: "prod_srv_ember" },
			{ productId: "prod_old" },
			{ seats: 4 },
			{ seats: null },
		]) {
			const store = new FakeStore({ memoryPendingGb: 1 });
			const { calls, handlers, jobs, notes } = hooks(store, { sub_m: live });
			await handlers.onSubscriptionActive?.(event("sub_m"));
			expect(calls).toEqual([]);
			await handlers.onOrderPaid?.(order("sub_m"));
			// Polar sends the order again: it is given back once.
			await handlers.onOrderPaid?.(order("sub_m"));
			expect(calls).toEqual([["giveBack", "ord_sub_m", "sub_m"]]);
			expect(store.record).toMatchObject({
				extraMemoryGb: 0,
				memorySubscriptionId: null,
			});
			expect(jobs).toEqual([]);
			expect(notes).toEqual([
				"Extra memory: a payment that does not fit this server was refunded",
			]);
		}
	});

	it("refunds a second checkout and keeps the first", async () => {
		const store = new FakeStore(PAID);
		const { calls, handlers, jobs } = hooks(store, {
			sub_2: { seats: 1 },
			sub_m: { seats: 3 },
		});
		await handlers.onSubscriptionActive?.(event("sub_2"));
		await handlers.onOrderPaid?.(order("sub_2"));
		expect(calls).toEqual([["giveBack", "ord_sub_2", "sub_2"]]);
		expect(store.record).toMatchObject(PAID);
		expect(jobs).toEqual([]);
	});

	it("refunds a payment for a server that is gone", async () => {
		for (const server of [
			fakeServer({ status: "deleting" }),
			fakeServer({ desiredState: "deleted" }),
		]) {
			const store = new FakeStore();
			const { calls, handlers } = hooks(store, {}, server);
			await handlers.onSubscriptionActive?.(event("sub_m"));
			await handlers.onOrderPaid?.(order("sub_m"));
			expect(calls).toEqual([["giveBack", "ord_sub_m", "sub_m"]]);
			expect(store.record.extraMemoryGb).toBe(0);
		}
	});

	it("moves the period on a renewal and applies nothing twice", async () => {
		const store = new FakeStore(PAID);
		const next = new Date("2027-01-26T12:00:00.000Z");
		const { handlers, jobs, notes } = hooks(store, {
			sub_m: { periodEnd: next, seats: 3 },
		});
		await handlers.onOrderPaid?.(order("sub_m"));
		await handlers.onOrderPaid?.(order("sub_m"));
		expect(store.record.memoryPeriodEnd).toEqual(next);
		expect(store.record.extraMemoryGb).toBe(3);
		expect(jobs).toEqual([]);
		expect(notes).toEqual([]);
	});

	it("keeps a customer whose product or limit changed since", async () => {
		const store = new FakeStore({ ...PAID, extraMemoryGb: 5 });
		const { calls, handlers } = hooks(store, {
			sub_m: { productId: "prod_old", seats: 5 },
		});
		await handlers.onOrderPaid?.(order("sub_m"));
		expect(store.record.extraMemoryGb).toBe(5);
		expect(calls).toEqual([]);
	});

	it("stops when the subscription moves to another product", async () => {
		const store = new FakeStore(PAID);
		const { handlers, live } = hooks(store, {
			sub_m: { productId: "prod_srv_ember", seats: 3 },
		});
		await handlers.onSubscriptionUpdated?.(event("sub_m"));
		expect(store.record).toMatchObject({
			extraMemoryGb: 0,
			memorySubscriptionId: "sub_m",
		});
		live.sub_m = { seats: 3 };
		await handlers.onSubscriptionUpdated?.(event("sub_m"));
		expect(store.record).toMatchObject(PAID);
	});

	it("takes the memory away when the subscription is revoked", async () => {
		const store = new FakeStore(PAID);
		const { handlers, jobs } = hooks(store, {
			sub_m: { status: "canceled" },
			sub_old: { status: "canceled" },
		});
		await handlers.onSubscriptionRevoked?.(event("sub_old"));
		expect(store.record.extraMemoryGb).toBe(3);
		await handlers.onSubscriptionRevoked?.(event("sub_m"));
		expect(store.record.extraMemoryGb).toBe(0);
		expect(store.record.memorySubscriptionId).toBeNull();
		expect(jobs).toEqual(["hibernate", "wake"]);
		// A late order of the ended subscription brings nothing back.
		await handlers.onOrderPaid?.(order("sub_m"));
		expect(store.record.extraMemoryGb).toBe(0);
	});

	it("brings the memory back once a failed payment goes through", async () => {
		const store = new FakeStore(PAID);
		const { handlers, live, notes } = hooks(store, {
			sub_m: { seats: 3, status: "past_due" },
		});
		await handlers.onSubscriptionUpdated?.(event("sub_m"));
		await handlers.onSubscriptionUpdated?.(event("sub_m"));
		expect(store.record).toMatchObject({
			extraMemoryGb: 0,
			memoryPeriodEnd: null,
			memorySubscriptionId: "sub_m",
		});
		live.sub_m = { seats: 3 };
		await handlers.onOrderPaid?.(order("sub_m"));
		expect(store.record).toMatchObject(PAID);
		expect(notes).toEqual([
			"Extra memory stopped: the payment failed. It comes back once it is paid",
			"Extra memory paid: 3 GB",
		]);
	});

	it("ends the unpaid subscription when it is bought again", async () => {
		const store = new FakeStore({ memorySubscriptionId: "sub_m" });
		const { calls, handlers } = hooks(store, {
			sub_2: { seats: 2 },
			sub_m: { seats: 3, status: "past_due" },
		});
		await handlers.onOrderPaid?.(order("sub_2"));
		expect(calls).toEqual([["stop", "sub_m"]]);
		expect(store.record).toMatchObject({
			extraMemoryGb: 2,
			memorySubscriptionId: "sub_2",
		});
	});

	it("ends the subscription when its running period was refunded", async () => {
		const start = new Date("2026-11-26T12:00:00.000Z");
		const refund = (fields: Record<string, unknown>) =>
			order("sub_m", {
				createdAt: start,
				status: "refunded",
				subscription: { currentPeriodStart: start, metadata: META },
				...fields,
			});
		const { calls, delegated, handlers } = hooks(new FakeStore(PAID));
		await handlers.onOrderRefunded?.(refund({ status: "partially_refunded" }));
		await handlers.onOrderRefunded?.(refund({ subscriptionId: "sub_old" }));
		expect(calls).toEqual([]);
		await handlers.onOrderRefunded?.(refund({}));
		expect(calls).toEqual([["stop", "sub_m"]]);
		expect(delegated).toEqual([]);
	});

	it("lets every other payment through to the plan's handlers", async () => {
		const { calls, delegated, handlers } = hooks(new FakeStore());
		const plain = { data: { id: "s", metadata: { serverId: "x" } } } as never;
		await handlers.onOrderPaid?.(plain);
		await handlers.onOrderRefunded?.(plain);
		await handlers.onSubscriptionActive?.(plain);
		await handlers.onSubscriptionRevoked?.(plain);
		await handlers.onSubscriptionUpdated?.(plain);
		await handlers.onSubscriptionCanceled?.(plain);
		await handlers.onSubscriptionUncanceled?.(plain);
		expect(delegated).toEqual([
			"order",
			"refunded",
			"active",
			"revoked",
			"updated",
			"canceled",
			"uncanceled",
		]);
		expect(calls).toEqual([]);
	});
});
