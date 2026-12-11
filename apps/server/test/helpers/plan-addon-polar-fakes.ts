import { expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { GAME_LIST } from "@alchemy/shared/games";
import {
	extraMemoryMonthlyCentsPerGb,
	extraServerMonthlyCents,
} from "@alchemy/shared/plan-addons";
import { PLANS, planSupportsGame } from "@alchemy/shared/plans";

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
export const polarOrder = { netAmount: 10_000 };

export function resetPolarCalls(): void {
	calls.length = 0;
	polarOrder.netAmount = 10_000;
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
		list: (args: Record<string, unknown>) => {
			calls.push({ args, method: "orders.list" });
			return Promise.resolve({
				result: {
					items: [{ id: "ord_last", netAmount: polarOrder.netAmount }],
				},
			});
		},
	},
	refunds: { create: record("refunds.create") },
	subscriptions: {
		revoke: record("subscriptions.revoke"),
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
		new PlanAddonWebhooks({ queue: test.deps.queue, store: test.deps.store })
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

export function subscriptionEvent(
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
