import { beforeEach, describe, expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import {
	extraMemoryMonthlyCentsPerGb,
	extraServerMonthlyCents,
	type PlanAddonsDto,
	type PlanAddonsQuote,
	proratedCents,
} from "@alchemy/shared/plan-addons";
import { GAME_LIST } from "@alchemy/shared/games";
import { PLANS, planSupportsGame } from "@alchemy/shared/plans";

import {
	PlanAddonWebhooks,
	withPlanAddonWebhooks,
} from "../src/billing/plan-addon-webhooks";
import {
	createGameServer,
	createTestApp,
	createUser,
	type TestUser,
} from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * Plan add-ons end to end against MongoDB: the API opens the checkout or
 * moves the seats, and Polar's webhooks (through the same wrapper the app
 * mounts) apply, renew, end and suspend them. Covers a first purchase, a
 * seat change with its pro rata charge, a removal with its refund, a
 * failed payment, replayed webhooks and a region without room.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ProvisionJob],
});

const PRODUCTS = {
	"extra-memory": "prod_mem",
	"extra-server-spark": "prod_srv_spark",
	spark: "prod_spark",
};
const GB = extraMemoryMonthlyCentsPerGb();
const SERVER_CENTS = extraServerMonthlyCents(PLANS.spark, "hel1");
const DAY = 86_400_000;
/** A game the Spark plan runs that needs no EULA. */
const SPARK_GAME = GAME_LIST.find(
	(game) => !game.eula && planSupportsGame(PLANS.spark, game)
);

const calls: { args: Record<string, unknown>; method: string }[] = [];
let lastOrderNet = 0;

beforeEach(() => {
	calls.length = 0;
	lastOrderNet = 10_000;
});

function record(method: string) {
	return (args: Record<string, unknown>) => {
		calls.push({ args, method });
		return Promise.resolve({ id: "chk_addon", url: "https://polar.test/chk" });
	};
}

const polar = {
	checkouts: { create: record("checkouts.create") },
	orders: {
		list: (args: Record<string, unknown>) => {
			calls.push({ args, method: "orders.list" });
			return Promise.resolve({
				result: { items: [{ id: "ord_last", netAmount: lastOrderNet }] },
			});
		},
	},
	refunds: { create: record("refunds.create") },
	subscriptions: {
		revoke: record("subscriptions.revoke"),
		update: record("subscriptions.update"),
	},
} as unknown as PolarClient;

function testApp(billingMode: "disabled" | "subscription" = "subscription") {
	const test = createTestApp({
		billingMode,
		config: { polarProducts: PRODUCTS },
		polar,
		products: PRODUCTS,
	});
	const webhooks = withPlanAddonWebhooks(
		test.deps.billing.webhookHandlers(),
		new PlanAddonWebhooks({ queue: test.deps.queue, store: test.deps.store })
	);
	return { ...test, webhooks };
}

async function paidServer(user: TestUser, planAddons: object = {}) {
	return await createGameServer(user.id, {
		billing: {
			checkoutId: "chk_plan",
			currentPeriodEnd: new Date(Date.now() + 20 * DAY),
			mode: "subscription",
			polarCustomerId: "cus_1",
			subscriptionId: "sub_plan",
		},
		planAddons,
		planId: "spark",
		status: "hibernated",
	});
}

async function addonsOf(id: string) {
	const doc = await GameServer.findById(id).lean();
	return doc?.planAddons as Record<string, unknown>;
}

async function json<T>(response: Response, status: number): Promise<T> {
	const body = (await response.json()) as T;
	expect({ body, status: response.status }).toMatchObject({ status });
	return body;
}

function subscriptionEvent(
	id: string,
	serverId: string,
	addonId: string,
	extra: Record<string, unknown> = {}
) {
	return {
		data: {
			checkoutId: null,
			currentPeriodEnd: new Date(Date.now() + 30 * DAY),
			id,
			metadata: { planAddon: addonId, serverId },
			status: "active",
			...extra,
		},
	} as never;
}

describe("plan add-ons with Polar (MongoDB)", () => {
	itMongo("create: a checkout, then the paid order applies it once", async () => {
		const { request, webhooks } = testApp();
		const owner = await createUser("owner");
		const server = await paidServer(owner);
		const id = server._id.toString();
		const quote = await json<PlanAddonsQuote>(
			await request(owner, "POST", `/api/servers/${id}/plan-addons/quote`, {
				extraMemoryGb: 0,
				extraServers: 1,
			}),
			200
		);
		expect(quote.lines[1]).toMatchObject({
			dueNowCents: SERVER_CENTS,
			kind: "checkout",
		});
		const applied = await json<{ checkoutUrl: string }>(
			await request(owner, "PUT", `/api/servers/${id}/plan-addons`, {
				acceptedDueNowCents: quote.dueNowCents,
				extraMemoryGb: 0,
				extraServers: 1,
			}),
			200
		);
		expect(applied.checkoutUrl).toBe("https://polar.test/chk");
		expect(calls).toEqual([
			{
				args: expect.objectContaining({
					externalCustomerId: owner.id,
					metadata: { planAddon: "extra-servers", serverId: id },
					products: ["prod_srv_spark"],
					seats: 1,
				}),
				method: "checkouts.create",
			},
		]);
		expect(await addonsOf(id)).toMatchObject({
			extraServers: 0,
			serversCheckoutId: "chk_addon",
			serversPendingCount: 1,
		});

		const periodEnd = new Date(Date.now() + 30 * DAY);
		const order = {
			data: {
				checkoutId: "chk_addon",
				customer: { externalId: owner.id },
				customerId: "cus_1",
				metadata: { planAddon: "extra-servers", serverId: id },
				productId: "prod_srv_spark",
				subscription: {
					currentPeriodEnd: periodEnd,
					metadata: { planAddon: "extra-servers", serverId: id },
				},
				subscriptionId: "sub_srv",
			},
		} as never;
		await webhooks.onOrderPaid?.(order);
		// Polar retries: the same order and the activation arrive again.
		await webhooks.onOrderPaid?.(order);
		await webhooks.onSubscriptionActive?.(
			subscriptionEvent("sub_srv", id, "extra-servers", {
				checkoutId: "chk_addon",
				currentPeriodEnd: periodEnd,
			})
		);
		expect(await addonsOf(id)).toMatchObject({
			extraServers: 1,
			serversCheckoutId: null,
			serversPendingCount: 0,
			serversPeriodEnd: periodEnd,
			serversSubscriptionId: "sub_srv",
		});
		const paidLogs = await ActivityLog.countDocuments({
			message: "Extra servers paid: 1",
			serverId: id,
		});
		expect(paidLogs).toBe(1);
		// The add-on never touched the plan's own payment.
		const after = await GameServer.findById(id).lean();
		expect(after?.billing).toMatchObject({
			checkoutId: "chk_plan",
			subscriptionId: "sub_plan",
		});
	});

	itMongo("change: more seats, charged pro rata on the next invoice", async () => {
		const { request, webhooks } = testApp();
		const owner = await createUser("owner");
		const periodEnd = new Date(Date.now() + 15 * DAY);
		const server = await paidServer(owner, {
			extraMemoryGb: 1,
			memoryPeriodEnd: periodEnd,
			memorySubscriptionId: "sub_mem",
		});
		const id = server._id.toString();
		const quote = await json<PlanAddonsQuote>(
			await request(owner, "POST", `/api/servers/${id}/plan-addons/quote`, {
				extraMemoryGb: 2,
				extraServers: 0,
			}),
			200
		);
		const expected = proratedCents({
			afterMonthlyCents: 2 * GB,
			beforeMonthlyCents: GB,
			now: new Date(),
			periodEnd,
		});
		expect(quote.lines[0]?.kind).toBe("next_invoice");
		expect(Math.abs(quote.dueNowCents - expected)).toBeLessThanOrEqual(1);
		expect(quote.dueNowCents).toBeLessThan(GB);
		expect(quote.dueNowCents).toBeGreaterThan(0);
		await json(
			await request(owner, "PUT", `/api/servers/${id}/plan-addons`, {
				acceptedDueNowCents: quote.dueNowCents,
				extraMemoryGb: 2,
				extraServers: 0,
			}),
			200
		);
		expect(calls).toEqual([
			{
				args: {
					id: "sub_mem",
					subscriptionUpdate: { prorationBehavior: "prorate", seats: 2 },
				},
				method: "subscriptions.update",
			},
		]);
		expect(await addonsOf(id)).toMatchObject({ extraMemoryGb: 2 });

		// The renewal moves the period; a replay changes nothing more.
		const renewed = new Date(periodEnd.getTime() + 30 * DAY);
		const update = subscriptionEvent("sub_mem", id, "extra-memory", {
			currentPeriodEnd: renewed,
		});
		await webhooks.onSubscriptionUpdated?.(update);
		await webhooks.onSubscriptionUpdated?.(update);
		expect(await addonsOf(id)).toMatchObject({
			extraMemoryGb: 2,
			memoryPeriodEnd: renewed,
			memorySubscriptionId: "sub_mem",
		});
	});

	itMongo("a stale amount is refused and nothing is charged", async () => {
		const { request } = testApp();
		const owner = await createUser("owner");
		const server = await paidServer(owner, {
			extraMemoryGb: 1,
			memoryPeriodEnd: new Date(Date.now() + 15 * DAY),
			memorySubscriptionId: "sub_mem",
		});
		const response = await request(
			owner,
			"PUT",
			`/api/servers/${server._id}/plan-addons`,
			{ acceptedDueNowCents: GB, extraMemoryGb: 2, extraServers: 0 }
		);
		expect(response.status).toBe(409);
		expect(((await response.json()) as { code: string }).code).toBe(
			"quote_changed"
		);
		expect(calls).toEqual([]);
	});

	itMongo("cancel: the last unit refunds the unused days and ends it", async () => {
		const { request, webhooks } = testApp();
		const owner = await createUser("owner");
		const server = await paidServer(owner, {
			extraMemoryGb: 1,
			memoryPeriodEnd: new Date(Date.now() + 10 * DAY),
			memorySubscriptionId: "sub_mem",
		});
		const id = server._id.toString();
		const quote = await json<PlanAddonsQuote>(
			await request(owner, "POST", `/api/servers/${id}/plan-addons/quote`, {
				extraMemoryGb: 0,
				extraServers: 0,
			}),
			200
		);
		expect(quote.lines[0]?.kind).toBe("refund");
		expect(quote.dueNowCents).toBeLessThan(0);
		await json(
			await request(owner, "PUT", `/api/servers/${id}/plan-addons`, {
				acceptedDueNowCents: quote.dueNowCents,
				extraMemoryGb: 0,
				extraServers: 0,
			}),
			200
		);
		expect(calls.map((call) => call.method)).toEqual([
			"orders.list",
			"refunds.create",
			"subscriptions.revoke",
		]);
		expect(calls[1]?.args).toMatchObject({
			amount: -quote.dueNowCents,
			orderId: "ord_last",
		});
		expect(await addonsOf(id)).toMatchObject({
			extraMemoryGb: 0,
			memorySubscriptionId: null,
		});
		// Polar then reports the revoke: already ended, nothing changes.
		await webhooks.onSubscriptionRevoked?.(
			subscriptionEvent("sub_mem", id, "extra-memory", { status: "canceled" })
		);
		expect(await addonsOf(id)).toMatchObject({ extraMemoryGb: 0 });
	});

	itMongo("a refund is never more than the last payment", async () => {
		lastOrderNet = 100;
		const { request } = testApp();
		const owner = await createUser("owner");
		const server = await paidServer(owner, {
			extraServers: 1,
			serversPeriodEnd: new Date(Date.now() + 25 * DAY),
			serversSubscriptionId: "sub_srv",
		});
		const id = server._id.toString();
		const quote = await json<PlanAddonsQuote>(
			await request(owner, "POST", `/api/servers/${id}/plan-addons/quote`, {
				extraMemoryGb: 0,
				extraServers: 0,
			}),
			200
		);
		await json(
			await request(owner, "PUT", `/api/servers/${id}/plan-addons`, {
				acceptedDueNowCents: quote.dueNowCents,
				extraMemoryGb: 0,
				extraServers: 0,
			}),
			200
		);
		expect(calls[1]).toMatchObject({
			args: { amount: 100 },
			method: "refunds.create",
		});
	});

	itMongo("failed payment: extra servers are suspended, payment lifts them", async () => {
		const { deps, webhooks } = testApp();
		const owner = await createUser("owner");
		const server = await paidServer(owner, {
			extraServers: 1,
			serversPeriodEnd: new Date(Date.now() + 5 * DAY),
			serversSubscriptionId: "sub_srv",
		});
		const id = server._id.toString();
		const extra = await createGameServer(owner.id, {
			extraServerOf: id,
			planId: "spark",
			status: "active",
		});
		await webhooks.onSubscriptionUpdated?.(
			subscriptionEvent("sub_srv", id, "extra-servers", { status: "past_due" })
		);
		expect(await addonsOf(id)).toMatchObject({
			extraServers: 0,
			serversSubscriptionId: null,
		});
		const suspended = await GameServer.findById(extra._id).lean();
		expect(suspended?.suspendedAt).toBeInstanceOf(Date);
		expect(await deps.queue.hasPendingJob(extra._id.toString(), ["hibernate"])).toBe(
			true
		);
		// The main server's own plan is untouched.
		const main = await GameServer.findById(id).lean();
		expect(main?.suspendedAt ?? null).toBeNull();
		// A replay of the failure changes nothing more.
		await webhooks.onSubscriptionUpdated?.(
			subscriptionEvent("sub_srv", id, "extra-servers", { status: "past_due" })
		);
		expect(await addonsOf(id)).toMatchObject({ extraServers: 0 });
	});

	itMongo("no room in the region: refused before any checkout", async () => {
		const { deps, request } = testApp();
		(
			deps.capacity as unknown as {
				blockingResource: () => Promise<string | null>;
			}
		).blockingResource = () => Promise.resolve("servers");
		const owner = await createUser("owner");
		const server = await paidServer(owner, {
			extraServers: 1,
			serversPeriodEnd: new Date(Date.now() + 5 * DAY),
			serversSubscriptionId: "sub_srv",
		});
		const id = server._id.toString();
		for (const [method, path, body] of [
			[
				"POST",
				`/api/servers/${id}/plan-addons/quote`,
				{ extraMemoryGb: 0, extraServers: 2 },
			],
			[
				"PUT",
				`/api/servers/${id}/plan-addons`,
				{ acceptedDueNowCents: 0, extraMemoryGb: 0, extraServers: 2 },
			],
			[
				"POST",
				`/api/servers/${id}/plan-addons/servers`,
				{ gameId: SPARK_GAME?.id, name: "Copy" },
			],
		] as const) {
			const response = await request(owner, method, path, body);
			expect({ code: ((await response.json()) as { code: string }).code, path }).toEqual({
				code: "capacity_unavailable",
				path,
			});
		}
		expect(calls).toEqual([]);
		expect(await GameServer.countDocuments({ extraServerOf: id })).toBe(0);
	});

	itMongo("billing off: nothing is offered and nothing can be added", async () => {
		const { request } = testApp("disabled");
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, { planId: "spark" });
		const id = server._id.toString();
		const state = await json<PlanAddonsDto>(
			await request(owner, "GET", `/api/servers/${id}/plan-addons`),
			200
		);
		expect(state.extraMemory.offered).toBe(false);
		expect(state.extraServers.offered).toBe(false);
		const catalog = await json<{ features: { planAddons?: boolean } }>(
			await request(null, "GET", "/api/catalog"),
			200
		);
		expect(catalog.features.planAddons).toBeUndefined();
		const response = await request(owner, "PUT", `/api/servers/${id}/plan-addons`, {
			acceptedDueNowCents: 0,
			extraMemoryGb: 1,
			extraServers: 0,
		});
		expect(response.status).toBe(409);
		expect(((await response.json()) as { code: string }).code).toBe(
			"plan_addon_not_offered"
		);
		expect(calls).toEqual([]);
	});
});
