import type { PolarClient } from "@alchemy/auth/lib/payments";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";

import { startsGame } from "../../src/provisioner/lifecycle";
import { createTestApp } from "./app";
import { pathConfig } from "./starts-paused-world";

/** A platform that bills, for the tests of servers nobody pays for (#35). */

const PRODUCTS = {
	blaze: "prod_blaze",
	ember: "prod_ember",
	inferno: "prod_inferno",
	spark: "prod_spark",
};
const FUTURE = new Date("2030-01-01T00:00:00.000Z");
export const PERIOD_START = new Date("2029-12-01T00:00:00.000Z");

/** What the fake Polar was asked, and how it answers. */
export const polarState = {
	calls: [] as string[],
	/** What a checkout lookup fails with. */
	checkoutError: null as Error | null,
	lookupFails: false,
	/** Statuses of the subscription's orders, newest first. */
	orders: [] as string[],
	revokeFails: false,
	/** More fields of every subscription than its id and status. */
	subscription: {} as Record<string, unknown>,
	subscriptionStatus: "active",
};

export function resetPolar() {
	polarState.calls.length = 0;
	polarState.checkoutError = null;
	polarState.lookupFails = false;
	polarState.orders = [];
	polarState.revokeFails = false;
	polarState.subscription = {};
	polarState.subscriptionStatus = "active";
}

export const fakePolar = {
	checkouts: {
		create: () => {
			polarState.calls.push("checkouts.create");
			return Promise.resolve({
				id: "chk_new",
				url: "https://polar.test/checkout/chk_new",
			});
		},
		get: ({ id }: { id: string }) =>
			polarState.checkoutError
				? Promise.reject(polarState.checkoutError)
				: Promise.resolve({ expiresAt: new Date(0), id, status: "expired" }),
	},
	orders: {
		list: () =>
			Promise.resolve({
				result: { items: polarState.orders.map((status) => ({ status })) },
			}),
	},
	subscriptions: {
		get: ({ id }: { id: string }) =>
			polarState.lookupFails
				? Promise.reject(new Error("polar is down"))
				: Promise.resolve({
						id,
						status: polarState.subscriptionStatus,
						...polarState.subscription,
					}),
		revoke: () => {
			polarState.calls.push("subscriptions.revoke");
			return polarState.revokeFails
				? Promise.reject(new Error("already canceled"))
				: Promise.resolve({});
		},
		update: () => {
			polarState.calls.push("subscriptions.update");
			return Promise.resolve({});
		},
	},
} as unknown as PolarClient;

export const billedApp = () =>
	createTestApp({
		billingMode: "subscription",
		config: pathConfig(false),
		polar: fakePolar,
		products: PRODUCTS,
	});
export type TestApp = ReturnType<typeof createTestApp>;

/** Runs the queue dry as the worker does; the start jobs it was given. */
export async function startJobsGiven(t: TestApp): Promise<string[]> {
	const given: string[] = [];
	for (;;) {
		const job = await t.deps.queue.claimNext("worker");
		if (!job) {
			return given;
		}
		if (await t.deps.queue.holdBack(job)) {
			continue;
		}
		if (startsGame(job)) {
			given.push(job.action);
		}
		await ProvisionJob.updateOne(
			{ _id: job._id },
			{ $set: { status: "succeeded" } }
		);
	}
}

export const stored = async (server: GameServerDoc) => {
	const fresh = await GameServer.findById(server._id).exec();
	if (!fresh) {
		throw new Error("server not found");
	}
	return fresh;
};

export const paidOrder = (server: GameServerDoc, subscriptionId: string) =>
	({
		data: {
			checkoutId: "chk_new",
			customer: { externalId: server.userId },
			customerId: "cus_1",
			metadata: { serverId: server._id.toString() },
			productId: "prod_ember",
			subscription: {
				currentPeriodEnd: FUTURE,
				metadata: { serverId: server._id.toString() },
			},
			subscriptionId,
		},
	}) as never;

export const paid = (fields: Record<string, unknown> = {}) => ({
	billing: {
		currentPeriodEnd: FUTURE,
		mode: "subscription",
		subscriptionId: "sub_1",
	},
	...fields,
});
