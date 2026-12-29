import { beforeEach, describe, expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import { PendingRevoke } from "@alchemy/db/models/pending-revoke.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";

import { DUPLICATE_UPGRADE_ACTIVITY } from "../src/billing/trial-upgrade-checkouts";
import { startTrialUpgradeCheckout } from "../src/routes/server-plan-checkout";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/** #89 (L1): every open trial-upgrade checkout of a server is honoured. */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, PendingRevoke, ProvisionJob],
});

const polar = {
	checkouts: 0,
	onRevoke: (): Promise<unknown> => Promise.resolve(),
	revoked: [] as string[],
};

beforeEach(() => {
	polar.checkouts = 0;
	polar.onRevoke = () => Promise.resolve();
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
	subscriptions: {
		get: ({ id }: { id: string }) => Promise.resolve({ id, status: "active" }),
		revoke: ({ id }: { id: string }) => {
			polar.revoked.push(id);
			return polar.onRevoke();
		},
	},
} as unknown as PolarClient;

const PRODUCTS = { blaze: "prod_blaze", ember: "prod_ember" };

/** A trial server with an ember checkout opened first, then a blaze one. */
async function trialWithTwoCheckouts() {
	const t = createTestApp({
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

	itMongo(
		"a second tab paid after the upgrade is ended and flagged",
		async () => {
			const { server, t } = await trialWithTwoCheckouts();
			const handlers = t.deps.billing.webhookHandlers();
			await handlers.onOrderPaid?.(order(server, "chk_1", "ember", "sub_1"));
			await handlers.onOrderPaid?.(order(server, "chk_2", "blaze", "sub_2"));
			// A redelivery flags nothing twice.
			await handlers.onOrderPaid?.(order(server, "chk_2", "blaze", "sub_2"));
			const stored = await fresh(server);
			expect(stored.billing.subscriptionId).toBe("sub_1");
			expect(stored.billing.upgradeCheckouts).toEqual([]);
			expect(polar.revoked).toEqual(["sub_2"]);
			const flagged = await ActivityLog.find({
				type: DUPLICATE_UPGRADE_ACTIVITY,
			}).lean();
			expect(flagged).toHaveLength(1);
			expect(flagged[0]?.metadata).toMatchObject({
				checkoutId: "chk_2",
				planId: "blaze",
				subscriptionId: "sub_2",
			});
		}
	);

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
			await handlers.onOrderPaid?.(order(server, "chk_2", "blaze", "sub_2"));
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
