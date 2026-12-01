import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { GameServer } from "@alchemy/db/models/game-server.model";
import mongoose from "mongoose";

import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * Static IP on subscription billing (money-addons): the add-on has no
 * checkout of its own any more, so a create asking for it is refused with
 * the plan type reason; a subscription bought before still turns it on.
 */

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
	if (mongo) {
		await Promise.all([
			GameServer.deleteMany({}),
			mongoose.connection.collection("user").deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);

const json = async <T>(response: Response): Promise<T> =>
	(await response.json()) as T;
const errorOf = async (response: Response) =>
	(await json<{ error: { code: string } }>(response)).error;

describe("v5 fixes: subscription Static IP at create", () => {
	itMongo(
		"the add-on is refused with the plan type reason, and no checkout of its own is made",
		async () => {
			const checkouts: { products: string[] }[] = [];
			const polar = {
				checkouts: {
					create: (args: { products: string[] }) => {
						checkouts.push(args);
						return Promise.resolve({
							id: `chk_${checkouts.length}`,
							url: `https://polar.test/${checkouts.length}`,
						});
					},
				},
			} as unknown as PolarClient;
			const { request } = createTestApp({
				billingMode: "subscription",
				polar,
				products: { spark: "prod_spark", "static-ip": "prod_ip" },
			});
			const owner = await createUser("sub-create-ip");
			const created = await request(owner, "POST", "/api/servers", {
				acceptEula: true,
				gameId: "minecraft-java",
				location: "fsn1",
				name: "Paid",
				planId: "spark",
				staticIp: true,
			});
			expect(created.status).toBe(409);
			expect(await errorOf(created)).toMatchObject({
				code: "addon_plan_type_unavailable",
				details: { reason: "plan_type" },
			});
			expect(checkouts).toEqual([]);
			expect(await GameServer.countDocuments({ userId: owner.id })).toBe(0);
		}
	);

	itMongo(
		"an add-on subscription bought before still turns the add-on on when paid",
		async () => {
			const { deps, request } = createTestApp({
				billingMode: "subscription",
				products: { spark: "prod_spark", "static-ip": "prod_ip" },
			});
			const owner = await createUser("sub-legacy-ip");
			const server = await createGameServer(owner.id, {
				billing: {
					mode: "subscription",
					staticIpCheckoutId: "chk_old",
					staticIpRequested: true,
					subscriptionId: "sub_plan",
				},
				staticIp: false,
			});
			const id = server._id.toString();
			const before = await json<{ staticIpPending?: boolean }>(
				await request(owner, "GET", `/api/servers/${id}`)
			);
			// Nothing waits for a checkout any more.
			expect(before.staticIpPending).toBeUndefined();
			await deps.billing.webhookHandlers().onSubscriptionActive?.({
				data: {
					checkoutId: "chk_old",
					currentPeriodEnd: new Date("2030-01-01"),
					customer: { externalId: owner.id },
					customerId: "cus_1",
					id: "sub_ip",
					metadata: { serverId: id },
					productId: "prod_ip",
				},
			} as never);
			const fresh = await GameServer.findById(id).lean();
			expect(fresh?.staticIp).toBe(true);
			expect(fresh?.billing.staticIpRequested).toBe(false);
			expect(fresh?.billing.staticIpSubscriptionId).toBe("sub_ip");
		}
	);
});
