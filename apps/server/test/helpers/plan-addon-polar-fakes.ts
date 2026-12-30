import { expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { GAME_LIST } from "@alchemy/shared/games";
import {
	extraMemoryMonthlyCentsPerGb,
	extraServerMonthlyCents,
} from "@alchemy/shared/plan-addons";
import { PLANS, planSupportsGame } from "@alchemy/shared/plans";

import { planAddonPayments } from "../../src/billing/plan-addon-polar";
import {
	PlanAddonWebhooks,
	withPlanAddonWebhooks,
} from "../../src/billing/plan-addon-webhooks";
import { createGameServer, createTestApp, type TestUser } from "./app";

/**
 * A fake Polar and an app with the plan add-on webhooks mounted as in
 * production, for the plan add-on MongoDB suites. Call
 * {@link resetPolarCalls} before each test.
 */
export const PRODUCTS = {
	"extra-memory": "prod_mem",
	"extra-server-spark": "prod_srv_spark",
	spark: "prod_spark",
};
export const GB = extraMemoryMonthlyCentsPerGb();
export const SERVER_CENTS = extraServerMonthlyCents(PLANS.spark, "hel1");
export const DAY = 86_400_000;
/** A game the Spark plan runs that needs no EULA. */
export const SPARK_GAME = GAME_LIST.find(
	(game) => !game.eula && planSupportsGame(PLANS.spark, game)
);

export const calls: { args: Record<string, unknown>; method: string }[] = [];
/** Net amount of the last order the fake Polar lists (refund cap). */
export const polarOrder = { netAmount: 10_000, refundedAmount: 0 };

interface LiveSubscription {
	cancelAtPeriodEnd: boolean;
	currentPeriodEnd: Date;
	productId: string;
	seats: number;
	status: string;
}

/** The subscriptions as the fake Polar has them now, by id. */
const subscriptions = new Map<string, LiveSubscription>();

function subscription(id: string): LiveSubscription {
	return (
		subscriptions.get(id) ?? {
			cancelAtPeriodEnd: false,
			currentPeriodEnd: new Date(Date.now() + 30 * DAY),
			productId: PRODUCTS["extra-memory"],
			seats: 1,
			status: "active",
		}
	);
}

/** Change what Polar says about a subscription (the webhooks read it). */
function setSubscription(id: string, change: Partial<LiveSubscription>): void {
	subscriptions.set(id, { ...subscription(id), ...change });
}

export function resetPolarCalls(): void {
	calls.length = 0;
	polarOrder.netAmount = 10_000;
	polarOrder.refundedAmount = 0;
	subscriptions.clear();
}

function record(method: string) {
	return (args: Record<string, unknown>) => {
		calls.push({ args, method });
		return Promise.resolve({ id: "chk_addon", url: "https://polar.test/chk" });
	};
}

const polar = {
	checkouts: { create: record("checkouts.create") },
	orders: {
		get: (args: { id: string }) =>
			Promise.resolve({
				id: args.id,
				...polarOrder,
			}),
		list: (args: Record<string, unknown>) => {
			calls.push({ args, method: "orders.list" });
			return Promise.resolve({
				result: {
					items: [{ id: "ord_last", ...polarOrder }],
				},
			});
		},
	},
	refunds: { create: record("refunds.create") },
	subscriptions: {
		get: (args: { id: string }) =>
			Promise.resolve({ id: args.id, ...subscription(args.id) }),
		revoke: (args: { id: string }) => {
			setSubscription(args.id, { status: "canceled" });
			return record("subscriptions.revoke")(args);
		},
		update: record("subscriptions.update"),
	},
} as unknown as PolarClient;

export function testApp(
	billingMode: "disabled" | "subscription" = "subscription"
) {
	const test = createTestApp({
		billingMode,
		config: { polarProducts: PRODUCTS },
		polar,
		products: PRODUCTS,
	});
	const webhooks = withPlanAddonWebhooks(
		test.deps.billing.webhookHandlers(),
		new PlanAddonWebhooks({
			payments: planAddonPayments(test.deps),
			queue: test.deps.queue,
			store: test.deps.store,
		})
	);
	return { ...test, webhooks };
}

export async function paidServer(user: TestUser, planAddons: object = {}) {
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

export async function addonsOf(id: string) {
	const doc = await GameServer.findById(id).lean();
	return doc?.planAddons as unknown as Record<string, unknown>;
}

export async function json<T>(response: Response, status: number): Promise<T> {
	const body = (await response.json()) as T;
	expect({ body, status: response.status }).toMatchObject({ status });
	return body;
}

/** The error code of a refused request (`{ error: { code } }`). */
export async function errorCode(response: Response): Promise<string> {
	const body = (await response.json()) as { error?: { code?: string } };
	return body.error?.code ?? `no code (HTTP ${response.status})`;
}

function productOf(addonId: string): string {
	return addonId === "extra-memory"
		? PRODUCTS["extra-memory"]
		: PRODUCTS["extra-server-spark"];
}

/** A subscription event; Polar then says the same about the subscription. */
export function subscriptionEvent(
	id: string,
	serverId: string,
	addonId: string,
	change: Partial<LiveSubscription> = {}
) {
	setSubscription(id, {
		productId: productOf(addonId),
		status: "active",
		...change,
	});
	return {
		data: {
			checkoutId: null,
			id,
			metadata: { planAddon: addonId, serverId },
			...subscription(id),
		},
	} as never;
}

/** The paid order of an add-on's subscription (its first or a renewal). */
export function paidOrder(
	subscriptionId: string,
	serverId: string,
	addonId: string,
	change: Partial<LiveSubscription> = {}
) {
	const metadata = { planAddon: addonId, serverId };
	setSubscription(subscriptionId, {
		productId: productOf(addonId),
		status: "active",
		...change,
	});
	const live = subscription(subscriptionId);
	return {
		data: {
			checkoutId: "chk_addon",
			customerId: "cus_1",
			id: `ord_${subscriptionId}`,
			metadata,
			productId: live.productId,
			subscription: { currentPeriodEnd: live.currentPeriodEnd, metadata },
			subscriptionId,
		},
	} as never;
}
