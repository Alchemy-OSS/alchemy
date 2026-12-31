import { beforeEach, describe, expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import { PendingRevoke } from "@alchemy/db/models/pending-revoke.model";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";

import type { CheckoutOrder } from "../src/billing/checkout-refund";
import { DUPLICATE_UPGRADE_ACTIVITY } from "../src/billing/duplicate-upgrade";
import { startTrialUpgradeCheckout } from "../src/routes/server-plan-checkout";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/** #89 (L1): every open trial-upgrade checkout of a server is honoured. */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, PendingRevoke, PlatformLock, ProvisionJob],
});

const BLAZE_CENTS = 2400;

const polar = {
	alerts: [] as string[],
	checkouts: 0,
	failRefunds: false,
	onRevoke: (): Promise<unknown> => Promise.resolve(),
	/** The paid orders by their subscription. */
	orders: new Map<string, CheckoutOrder>(),
	refunds: [] as number[],
	revoked: [] as string[],
};

beforeEach(() => {
	polar.alerts.length = 0;
	polar.checkouts = 0;
	polar.failRefunds = false;
	polar.onRevoke = () => Promise.resolve();
	polar.orders.clear();
	polar.refunds.length = 0;
	polar.revoked.length = 0;
});

const fakePolar = {
	checkouts: {
		create: () => {
			polar.checkouts += 1;
			const id = `chk_${polar.checkouts}`;
			return Promise.resolve({ id, url: `https://polar.test/${id}` });
		},
	},
	orders: {
		list: ({ subscriptionId }: { subscriptionId: string }) => {
			const paid = polar.orders.get(subscriptionId);
			return Promise.resolve({ result: { items: paid ? [{ ...paid }] : [] } });
		},
	},
	refunds: {
		create: ({ amount, orderId }: { amount: number; orderId: string }) => {
			if (polar.failRefunds) {
				return Promise.reject(new Error("Polar refused the refund"));
			}
			for (const each of polar.orders.values()) {
				if (each.id === orderId) {
					each.refundedAmount = (each.refundedAmount ?? 0) + amount;
				}
			}
			polar.refunds.push(amount);
			return Promise.resolve({ id: "ref_1" });
		},
	},
	subscriptions: {
		get: ({ id }: { id: string }) =>
			Promise.resolve({
				id,
				status: polar.revoked.includes(id) ? "canceled" : "active",
			}),
		revoke: async ({ id }: { id: string }) => {
			await polar.onRevoke();
			polar.revoked.push(id);
			return { id };
		},
	},
} as unknown as PolarClient;

const PRODUCTS = { blaze: "prod_blaze", ember: "prod_ember" };

/** A trial server with an ember checkout opened first, then a blaze one. */
async function trialWithTwoCheckouts() {
	const t = createTestApp({
		billingAlert: (event) => {
			polar.alerts.push(event.key);
			return Promise.resolve();
		},
		billingMode: "subscription",
		polar: fakePolar,
		products: PRODUCTS,
	});
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id, {
		desiredState: "hibernated",
		planId: "spark",
		status: "hibernated",
		trial: {
			active: true,
			deletionWarnedAt: null,
			freeMinutesRemaining: 600,
			lastActiveAt: new Date(),
			meteredThrough: null,
			upgradePlanId: null,
		},
	});
	await startTrialUpgradeCheckout(t.deps, server, "ember", owner);
	await startTrialUpgradeCheckout(t.deps, server, "blaze", owner);
	return { server, t };
}

const order = (
	server: GameServerDoc,
	checkoutId: string,
	plan: keyof typeof PRODUCTS,
	subscriptionId: string
) =>
	({
		data: {
			checkoutId,
			customer: { externalId: server.userId },
			customerId: "cus_1",
			metadata: { planId: plan, serverId: server._id.toString() },
			productId: PRODUCTS[plan],
			subscription: { metadata: { serverId: server._id.toString() } },
			subscriptionId,
		},
	}) as never;

/** The second tab was paid: Polar has the order and sends its two events. */
function payBlaze(server: GameServerDoc) {
	polar.orders.set("sub_2", {
		checkoutId: "chk_2",
		id: "ord_2",
		netAmount: BLAZE_CENTS,
		refundedAmount: 0,
		status: "paid",
	});
	return order(server, "chk_2", "blaze", "sub_2");
}

const blazeActive = (server: GameServerDoc) =>
	({
		data: {
			checkoutId: "chk_2",
			currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
			customer: { externalId: server.userId },
			customerId: "cus_1",
			id: "sub_2",
			metadata: { planId: "blaze", serverId: server._id.toString() },
			productId: PRODUCTS.blaze,
			status: "active",
		},
	}) as never;

const flagged = () =>
	ActivityLog.find({ type: DUPLICATE_UPGRADE_ACTIVITY }).lean().exec();

const fresh = async (server: GameServerDoc) =>
	(await GameServer.findById(server._id).lean().exec()) as GameServerDoc;

describe("trial-upgrade checkouts (#89 L1)", () => {
	itMongo("lists every checkout; the newest is the recorded one", async () => {
		const { server } = await trialWithTwoCheckouts();
		const stored = await fresh(server);
		expect(stored.billing.checkoutId).toBe("chk_2");
		expect(stored.trial?.upgradePlanId).toBe("blaze");
		expect(stored.billing.upgradeCheckouts).toEqual([
			{ checkoutId: "chk_1", planId: "ember" },
			{ checkoutId: "chk_2", planId: "blaze" },
		]);
	});

	itMongo("starts paused: no checkout, even for a trial asleep", async () => {
		const { server, t } = await trialWithTwoCheckouts();
		const owner = await createUser("paused");
		const deps = {
			...t.deps,
			config: { ...t.deps.config, startsPaused: true },
		};
		await expect(
			startTrialUpgradeCheckout(deps, server, "ember", owner)
		).rejects.toMatchObject({ code: "starts_paused", status: 503 });
		expect(polar.checkouts).toBe(2);
		expect((await fresh(server)).billing.checkoutId).toBe("chk_2");
	});

	itMongo("paying the first tab upgrades to the plan it paid", async () => {
		const { server, t } = await trialWithTwoCheckouts();
		const handlers = t.deps.billing.webhookHandlers();
		await handlers.onOrderPaid?.(order(server, "chk_1", "ember", "sub_1"));
		const stored = await fresh(server);
		expect(stored.trial).toBeNull();
		expect(stored.billing.mode).toBe("subscription");
		expect(stored.billing.subscriptionId).toBe("sub_1");
		expect(stored.billing.checkoutId).toBe("chk_1");
		expect([stored.planId, stored.billing.pendingUpgradePlanId]).toContain(
			"ember"
		);
		expect(stored.billing.upgradeCheckouts).toEqual([
			{ checkoutId: "chk_2", planId: "blaze" },
		]);
		expect(polar.revoked).toEqual([]);
	});

	itMongo("a second tab paid after the upgrade is refunded once", async () => {
		const { server, t } = await trialWithTwoCheckouts();
		const handlers = t.deps.billing.webhookHandlers();
		await handlers.onOrderPaid?.(order(server, "chk_1", "ember", "sub_1"));
		const second = payBlaze(server);
		await handlers.onOrderPaid?.(second);
		// A redelivery refunds and logs nothing twice.
		await handlers.onOrderPaid?.(second);
		const stored = await fresh(server);
		expect(stored.billing.subscriptionId).toBe("sub_1");
		expect(stored.billing.upgradeCheckouts).toEqual([]);
		expect(polar.refunds).toEqual([BLAZE_CENTS]);
		expect(polar.revoked).toEqual(["sub_2"]);
		expect(polar.alerts).toEqual([]);
		const logged = await flagged();
		expect(logged).toHaveLength(1);
		expect(logged[0]?.metadata).toMatchObject({
			checkoutId: "chk_2",
			planId: "blaze",
			refundedCents: BLAZE_CENTS,
			subscriptionId: "sub_2",
		});
	});

	itMongo("two events of it at once refund it once", async () => {
		const { server, t } = await trialWithTwoCheckouts();
		const handlers = t.deps.billing.webhookHandlers();
		await handlers.onOrderPaid?.(order(server, "chk_1", "ember", "sub_1"));
		const second = payBlaze(server);
		await Promise.all([
			handlers.onOrderPaid?.(second),
			handlers.onSubscriptionActive?.(blazeActive(server)),
		]);
		expect(polar.refunds).toEqual([BLAZE_CENTS]);
		expect(await flagged()).toHaveLength(1);
	});

	itMongo("an event before the order leaves the checkout listed", async () => {
		const { server, t } = await trialWithTwoCheckouts();
		const handlers = t.deps.billing.webhookHandlers();
		await handlers.onOrderPaid?.(order(server, "chk_1", "ember", "sub_1"));
		await handlers.onSubscriptionActive?.(blazeActive(server));
		expect(polar.refunds).toEqual([]);
		expect(polar.revoked).toContain("sub_2");
		expect(await flagged()).toEqual([]);
		expect((await fresh(server)).billing.upgradeCheckouts).toEqual([
			{ checkoutId: "chk_2", planId: "blaze" },
		]);
		await handlers.onOrderPaid?.(payBlaze(server));
		expect(polar.refunds).toEqual([BLAZE_CENTS]);
		expect((await fresh(server)).billing.upgradeCheckouts).toEqual([]);
	});

	itMongo("a refund that fails reaches the operators once", async () => {
		const { server, t } = await trialWithTwoCheckouts();
		const handlers = t.deps.billing.webhookHandlers();
		await handlers.onOrderPaid?.(order(server, "chk_1", "ember", "sub_1"));
		const second = payBlaze(server);
		polar.failRefunds = true;
		for (const _ of [1, 2]) {
			// Thrown, so Polar sends the event again.
			await expect(
				Promise.resolve(handlers.onOrderPaid?.(second))
			).rejects.toThrow("Polar refused the refund");
		}
		expect(polar.alerts).toEqual(["duplicate_upgrade_refund:sub_2"]);
		expect(polar.revoked).toContain("sub_2");
		expect(await flagged()).toEqual([]);
		polar.failRefunds = false;
		await handlers.onOrderPaid?.(second);
		expect(polar.refunds).toEqual([BLAZE_CENTS]);
		expect((await fresh(server)).billing.upgradeCheckouts).toEqual([]);
	});

	itMongo(
		"a second paid checkout leaves the list after its subscription ended",
		async () => {
			const { server, t } = await trialWithTwoCheckouts();
			const handlers = t.deps.billing.webhookHandlers();
			await handlers.onOrderPaid?.(order(server, "chk_1", "ember", "sub_1"));
			let listed: unknown;
			polar.onRevoke = async () => {
				listed = (await fresh(server)).billing.upgradeCheckouts;
				throw new Error("polar is down");
			};
			await handlers.onOrderPaid?.(payBlaze(server));
			expect(listed).toMatchObject([{ checkoutId: "chk_2" }]);
			expect((await fresh(server)).billing.upgradeCheckouts).toEqual([]);
			// The failed end is queued and tried again.
			expect(await PendingRevoke.countDocuments({ _id: "sub_2" })).toBe(1);
		}
	);

	itMongo(
		"a checkout never opened for the server still binds nothing",
		async () => {
			const { server, t } = await trialWithTwoCheckouts();
			const handlers = t.deps.billing.webhookHandlers();
			await handlers.onOrderPaid?.(
				order(server, "chk_other", "ember", "sub_9")
			);
			const stored = await fresh(server);
			expect(stored.trial?.active).toBe(true);
			expect(stored.billing.subscriptionId ?? null).toBeNull();
			expect(polar.revoked).toEqual([]);
		}
	);
});
