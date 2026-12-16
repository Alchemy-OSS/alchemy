import { describe, expect, it } from "bun:test";

import {
	PlanAddonWebhooks,
	planAddonOf,
	withPlanAddonWebhooks,
} from "../src/billing/plan-addon-webhooks";
import { FakeStore, fakeServer, PERIOD_END } from "./helpers/plan-addons-fakes";

describe("plan add-on webhooks", () => {
	function hooks(store: FakeStore) {
		const jobs: string[] = [];
		const delegated: string[] = [];
		const notes: string[] = [];
		const server = fakeServer({ status: "active" });
		const webhooks = new PlanAddonWebhooks({
			addons: store,
			logActivity: ({ message }) => {
				notes.push(message);
				return Promise.resolve();
			},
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
				onSubscriptionActive: mark("active"),
				onSubscriptionCanceled: mark("canceled"),
				onSubscriptionRevoked: mark("revoked"),
				onSubscriptionUpdated: mark("updated"),
			} as never,
			webhooks
		);
		return { delegated, handlers, jobs, notes };
	}

	const META = {
		planAddon: "extra-memory",
		serverId: "507f1f77bcf86cd799439011",
	};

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
		const { delegated, handlers, jobs, notes } = hooks(store);
		await handlers.onSubscriptionActive?.({
			data: {
				checkoutId: "co_1",
				currentPeriodEnd: PERIOD_END,
				id: "sub_m",
				metadata: META,
			},
		} as never);
		expect(store.record.extraMemoryGb).toBe(3);
		expect(store.record.memorySubscriptionId).toBe("sub_m");
		expect(store.record.memoryPeriodEnd).toEqual(PERIOD_END);
		expect(store.record.memoryCheckoutId).toBeNull();
		expect(jobs).toEqual(["hibernate", "wake"]);
		expect(notes).toEqual(["Extra memory paid: 3 GB"]);
		// The plan's own payment handling never sees it.
		expect(delegated).toEqual([]);
	});

	it("moves the period on a renewal and applies nothing twice", async () => {
		const store = new FakeStore({
			extraMemoryGb: 3,
			memoryPeriodEnd: PERIOD_END,
			memorySubscriptionId: "sub_m",
		});
		const { handlers, jobs } = hooks(store);
		const next = new Date("2027-01-26T12:00:00.000Z");
		await handlers.onOrderPaid?.({
			data: {
				checkoutId: null,
				metadata: META,
				subscription: { currentPeriodEnd: next, metadata: META },
				subscriptionId: "sub_m",
			},
		} as never);
		expect(store.record.memoryPeriodEnd).toEqual(next);
		expect(store.record.extraMemoryGb).toBe(3);
		expect(jobs).toEqual([]);
	});

	it("takes the memory away when the subscription is revoked", async () => {
		const store = new FakeStore({
			extraMemoryGb: 3,
			memoryPeriodEnd: PERIOD_END,
			memorySubscriptionId: "sub_m",
		});
		const { handlers, jobs } = hooks(store);
		await handlers.onSubscriptionRevoked?.({
			data: { id: "sub_old", metadata: META },
		} as never);
		expect(store.record.extraMemoryGb).toBe(3);
		await handlers.onSubscriptionRevoked?.({
			data: { id: "sub_m", metadata: META },
		} as never);
		expect(store.record.extraMemoryGb).toBe(0);
		expect(store.record.memorySubscriptionId).toBeNull();
		expect(jobs).toEqual(["hibernate", "wake"]);
	});

	it("lets every other payment through to the plan's handlers", async () => {
		const { delegated, handlers } = hooks(new FakeStore());
		const plain = { data: { id: "s", metadata: { serverId: "x" } } } as never;
		await handlers.onOrderPaid?.(plain);
		await handlers.onSubscriptionActive?.(plain);
		await handlers.onSubscriptionRevoked?.(plain);
		await handlers.onSubscriptionUpdated?.(plain);
		await handlers.onSubscriptionCanceled?.(plain);
		expect(delegated).toEqual([
			"order",
			"active",
			"revoked",
			"updated",
			"canceled",
		]);
	});
});
