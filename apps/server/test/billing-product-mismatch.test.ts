import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { ProvisionAction } from "@alchemy/shared/api";
import { PLANS, type PlanId } from "@alchemy/shared/plans";

import { PLAN_CHANGE_PRORATION } from "../src/billing/plan-move";
import { BillingService } from "../src/billing/service";
import { JobQueue } from "../src/provisioner/queue";
import { ServerBus } from "../src/realtime/bus";
import { ServerStore } from "../src/services/server-store";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * Security audit items 5 and 3: plan changes are charged at once, and a
 * subscription moved to another product outside the app (the Polar
 * customer portal) never leaves a server running on a plan nobody pays for.
 */

const OWNER = "user-9";
const PERIOD_END = new Date("2030-01-01T00:00:00.000Z");
const NEXT_PERIOD_END = new Date("2030-02-01T00:00:00.000Z");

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

beforeEach(async () => {
	calls.length = 0;
	liveProducts.clear();
	updateHook = null;
	updateFails = false;
	if (mongo) {
		await Promise.all([
			ActivityLog.deleteMany({}),
			GameServer.deleteMany({}),
			ProvisionJob.deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);

const calls: { args: unknown; method: string }[] = [];
/** Product each subscription carries at Polar right now. */
const liveProducts = new Map<string, string>();
/** Runs inside `subscriptions.update`, before Polar's answer returns. */
let updateHook: (() => Promise<void>) | null = null;
let updateFails = false;

const fakePolar = {
	subscriptions: {
		get: (args: { id: string }) => {
			calls.push({ args, method: "subscriptions.get" });
			return Promise.resolve({
				id: args.id,
				productId: liveProducts.get(args.id),
				status: "active",
			});
		},
		update: async (args: {
			id: string;
			subscriptionUpdate: { productId: string };
		}) => {
			calls.push({ args, method: "subscriptions.update" });
			if (updateFails) {
				throw new Error("card declined");
			}
			liveProducts.set(args.id, args.subscriptionUpdate.productId);
			await updateHook?.();
			return {};
		},
	},
} as unknown as PolarClient;

function makeBilling() {
	const store = new ServerStore(new ServerBus(), { dnsZone: null });
	const queue = new JobQueue();
	const billing = new BillingService({
		mode: "subscription",
		polar: fakePolar,
		products: {
			blaze: "prod_blaze",
			ember: "prod_ember",
			spark: "prod_spark",
			"static-ip": "prod_ip",
		},
		queue,
		store,
		successUrl: "https://app.test/success",
	});
	return { billing, handlers: billing.webhookHandlers() };
}

/** A paid, running server whose plan subscription is `sub_1`. */
function paidServer(planId: PlanId, fields: Record<string, unknown> = {}) {
	return GameServer.create({
		billing: {
			currentPeriodEnd: PERIOD_END,
			mode: "subscription",
			subscriptionId: "sub_1",
		},
		gameId: "minecraft-java",
		location: "nbg1",
		name: "Paid server",
		planId,
		slug: `mc-${Math.random().toString(36).slice(2, 10)}`,
		status: "active",
		userId: OWNER,
		...fields,
	});
}

/** A `subscription.updated` payload of an active subscription. */
function updated(
	subscriptionId: string,
	productId: string,
	metadata: Record<string, unknown> = {}
) {
	return {
		data: {
			currentPeriodEnd: NEXT_PERIOD_END,
			customer: { externalId: OWNER },
			customerId: "cus_1",
			id: subscriptionId,
			metadata,
			productId,
			status: "active",
		},
	} as never;
}

const load = (id: unknown) => GameServer.findById(id).lean().exec();

const jobCount = (action: ProvisionAction) =>
	ProvisionJob.countDocuments({ action }).exec();

const activityCount = (type: string) =>
	ActivityLog.countDocuments({ type }).exec();

describe("plan change proration (mongo)", () => {
	itMongo(
		"an upgrade adds the difference to the next invoice (prorate)",
		async () => {
			const { billing } = makeBilling();
			const server = await paidServer("ember");
			const result = await billing.changePlan(server, PLANS.blaze);
			expect(result).toEqual({ updated: true });
			expect(PLAN_CHANGE_PRORATION).toBe("prorate");
			expect(calls).toEqual([
				{
					args: {
						id: "sub_1",
						subscriptionUpdate: {
							productId: "prod_blaze",
							prorationBehavior: "prorate",
						},
					},
					method: "subscriptions.update",
				},
			]);
		}
	);

	itMongo(
		"a downgrade moves the subscription at once, credited on the next invoice",
		async () => {
			const { billing } = makeBilling();
			const server = await paidServer("blaze");
			await billing.changePlan(server, PLANS.ember);
			expect(calls[0]?.args).toEqual({
				id: "sub_1",
				subscriptionUpdate: {
					productId: "prod_ember",
					prorationBehavior: "prorate",
				},
			});
		}
	);
});

describe("subscription product mismatch (mongo)", () => {
	itMongo(
		"portal downgrade suspends once; only the right product lifts it",
		async () => {
			const { handlers } = makeBilling();
			const server = await paidServer("blaze");
			const serverId = server._id.toString();
			liveProducts.set("sub_1", "prod_ember");

			await handlers.onSubscriptionUpdated?.(updated("sub_1", "prod_ember"));
			let fresh = await load(serverId);
			expect(fresh?.suspendedAt).toBeInstanceOf(Date);
			expect(fresh?.desiredState).toBe("hibernated");
			expect(fresh?.planId).toBe("blaze");
			// The cheaper product does not extend the paid period.
			expect(fresh?.billing.currentPeriodEnd?.toISOString()).toBe(
				PERIOD_END.toISOString()
			);
			expect(await jobCount("hibernate")).toBe(1);
			expect(await activityCount("billing.suspended")).toBe(1);

			// Repeated webhooks (and the renewal order) change nothing more.
			await handlers.onSubscriptionUpdated?.(updated("sub_1", "prod_ember"));
			await handlers.onOrderPaid?.({
				data: {
					customer: { externalId: OWNER },
					customerId: "cus_1",
					metadata: { serverId },
					productId: "prod_ember",
					subscription: { currentPeriodEnd: NEXT_PERIOD_END, metadata: {} },
					subscriptionId: "sub_1",
				},
			} as never);
			expect(await jobCount("hibernate")).toBe(1);
			expect(await activityCount("billing.suspended")).toBe(1);

			// A late event with the old product does not lift the suspension
			// while Polar still reports the cheaper product.
			await GameServer.updateOne(
				{ _id: serverId },
				{ $set: { status: "suspended" } }
			);
			await handlers.onSubscriptionUpdated?.(updated("sub_1", "prod_blaze"));
			fresh = await load(serverId);
			expect(fresh?.suspendedAt).toBeInstanceOf(Date);
			expect(await jobCount("wake")).toBe(0);

			// The subscription is moved back: the server wakes on its plan.
			liveProducts.set("sub_1", "prod_blaze");
			await handlers.onSubscriptionUpdated?.(updated("sub_1", "prod_blaze"));
			fresh = await load(serverId);
			expect(fresh?.suspendedAt).toBeNull();
			expect(fresh?.status).toBe("hibernated");
			expect(await jobCount("wake")).toBe(1);
		}
	);

	itMongo(
		"portal upgrade keeps the server on its plan and is noted once",
		async () => {
			const { handlers } = makeBilling();
			const server = await paidServer("ember");
			const serverId = server._id.toString();
			liveProducts.set("sub_1", "prod_blaze");

			await handlers.onSubscriptionUpdated?.(updated("sub_1", "prod_blaze"));
			await handlers.onSubscriptionUpdated?.(updated("sub_1", "prod_blaze"));
			const fresh = await load(serverId);
			expect(fresh?.suspendedAt ?? null).toBeNull();
			expect(fresh?.status).toBe("active");
			expect(fresh?.planId).toBe("ember");
			expect(fresh?.pendingPlanId ?? null).toBeNull();
			// The larger product pays for the plan, so the period is extended.
			expect(fresh?.billing.currentPeriodEnd?.toISOString()).toBe(
				NEXT_PERIOD_END.toISOString()
			);
			expect(await ProvisionJob.countDocuments({}).exec()).toBe(0);
			expect(await activityCount("billing.product_mismatch")).toBe(1);
			expect(await activityCount("billing.suspended")).toBe(0);
		}
	);

	itMongo(
		"the app's own plan change is not a mismatch while it is in flight",
		async () => {
			const { billing, handlers } = makeBilling();
			const server = await paidServer("blaze");
			const serverId = server._id.toString();
			liveProducts.set("sub_1", "prod_blaze");
			// Polar delivers `subscription.updated` before its API call returns,
			// so before `changeServerPlan` has saved the new plan.
			updateHook = async () => {
				await handlers.onSubscriptionUpdated?.(updated("sub_1", "prod_ember"));
			};
			await billing.changePlan(server, PLANS.ember);
			let fresh = await load(serverId);
			expect(fresh?.planId).toBe("blaze");
			expect(fresh?.suspendedAt ?? null).toBeNull();
			expect(await jobCount("hibernate")).toBe(0);
			expect(await activityCount("billing.suspended")).toBe(0);

			// `changeServerPlan` saves the plan; later events simply match.
			await GameServer.updateOne(
				{ _id: serverId },
				{ $set: { planId: "ember" } }
			);
			await handlers.onSubscriptionUpdated?.(updated("sub_1", "prod_ember"));
			fresh = await load(serverId);
			expect(fresh?.suspendedAt ?? null).toBeNull();
			expect(await jobCount("hibernate")).toBe(0);
		}
	);

	itMongo(
		"a late event with the old product is ignored after an app upgrade",
		async () => {
			const { handlers } = makeBilling();
			// The app moved ember -> blaze and saved it; Polar reports blaze.
			const server = await paidServer("blaze");
			liveProducts.set("sub_1", "prod_blaze");
			await handlers.onSubscriptionUpdated?.(updated("sub_1", "prod_ember"));
			const fresh = await load(server._id);
			expect(fresh?.suspendedAt ?? null).toBeNull();
			expect(fresh?.billing.currentPeriodEnd?.toISOString()).toBe(
				PERIOD_END.toISOString()
			);
			expect(await ProvisionJob.countDocuments({}).exec()).toBe(0);
		}
	);

	itMongo(
		"a plan change Polar rejected leaves no in-flight marker behind",
		async () => {
			const { billing, handlers } = makeBilling();
			const server = await paidServer("blaze");
			updateFails = true;
			await expect(billing.changePlan(server, PLANS.ember)).rejects.toThrow();
			// The same product arriving later is a portal downgrade.
			liveProducts.set("sub_1", "prod_ember");
			await handlers.onSubscriptionUpdated?.(updated("sub_1", "prod_ember"));
			const fresh = await load(server._id);
			expect(fresh?.suspendedAt).toBeInstanceOf(Date);
		}
	);

	itMongo(
		"a plan subscription moved to the Static IP product is not the add-on",
		async () => {
			const { handlers } = makeBilling();
			const server = await paidServer("ember", { staticIp: false });
			const serverId = server._id.toString();
			liveProducts.set("sub_1", "prod_ip");
			const event = updated("sub_1", "prod_ip", { serverId });

			await handlers.onSubscriptionUpdated?.(event);
			await handlers.onSubscriptionUpdated?.(event);
			const fresh = await load(serverId);
			expect(fresh?.staticIp).toBe(false);
			expect(fresh?.billing.staticIpSubscriptionId ?? null).toBeNull();
			expect(fresh?.billing.subscriptionId).toBe("sub_1");
			// The plan is no longer paid for: the server is suspended, once.
			expect(fresh?.suspendedAt).toBeInstanceOf(Date);
			expect(await jobCount("hibernate")).toBe(1);
			expect(await activityCount("billing.suspended")).toBe(1);
		}
	);

	itMongo(
		"an add-on subscription moved to a plan product lapses the add-on only",
		async () => {
			const { handlers } = makeBilling();
			const server = await paidServer("ember", {
				billing: {
					currentPeriodEnd: PERIOD_END,
					mode: "subscription",
					staticIpSubscriptionId: "sub_ip",
					subscriptionId: "sub_1",
				},
				staticIp: true,
			});
			const serverId = server._id.toString();
			liveProducts.set("sub_ip", "prod_ember");
			const event = updated("sub_ip", "prod_ember", {
				addon: "static-ip",
				serverId,
			});

			await handlers.onSubscriptionUpdated?.(event);
			// Repeated: the add-on is already off; still no plan binding.
			await handlers.onSubscriptionUpdated?.(event);
			const fresh = await load(serverId);
			expect(fresh?.staticIp).toBe(false);
			expect(fresh?.billing.staticIpSubscriptionId ?? null).toBeNull();
			expect(fresh?.billing.subscriptionId).toBe("sub_1");
			expect(fresh?.suspendedAt ?? null).toBeNull();
			expect(fresh?.billing.currentPeriodEnd?.toISOString()).toBe(
				PERIOD_END.toISOString()
			);
			expect(await activityCount("server.static_ip_disabled")).toBe(1);
		}
	);

	itMongo(
		"a late plan-product event does not lapse an add-on that is back on its product",
		async () => {
			const { handlers } = makeBilling();
			const server = await paidServer("ember", {
				billing: {
					currentPeriodEnd: PERIOD_END,
					mode: "subscription",
					staticIpSubscriptionId: "sub_ip",
					subscriptionId: "sub_1",
				},
				staticIp: true,
			});
			liveProducts.set("sub_ip", "prod_ip");
			await handlers.onSubscriptionUpdated?.(
				updated("sub_ip", "prod_ember", { addon: "static-ip" })
			);
			const fresh = await load(server._id);
			expect(fresh?.staticIp).toBe(true);
			expect(fresh?.billing.staticIpSubscriptionId).toBe("sub_ip");
		}
	);
});
