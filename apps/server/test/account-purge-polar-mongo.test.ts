import { describe, expect } from "bun:test";
import { ALCHEMY_CUSTOMER_METADATA } from "@alchemy/auth/lib/payments";
import { toObjectId } from "@alchemy/db/ids";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { PolarCustomerLink } from "@alchemy/db/models/polar-customer-link.model";
import mongoose from "mongoose";

import { purgeAccount } from "../src/services/account-purge";
import { createGameServer, createUser } from "./helpers/app";
import {
	type FakeSubscription,
	fakePurgePolar,
} from "./helpers/fake-purge-polar";
import { registerMongoSuite } from "./helpers/mongo-suite";

/** #89 M7: what happens to the Polar customer when its account is deleted. */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [GameServer, PolarCustomerLink],
});

const PRODUCTS = { ember: "prod_ember" };

function subscription(
	id: string,
	productId: string,
	metadata: Record<string, unknown> = {}
): FakeSubscription {
	return { id, metadata, productId, status: "active" };
}

function userExists(id: string) {
	return mongoose.connection
		.collection("user")
		.findOne({ _id: toObjectId(id) });
}

describe("the Polar customer of a deleted account", () => {
	itMongo("goes when only Alchemy's subscriptions run on it", async () => {
		const user = await createUser("ada");
		const { deleted, polar, revoked } = fakePurgePolar(
			[
				{
					createdAt: new Date(),
					email: user.email,
					externalId: user.id,
					id: "p1",
				},
			],
			[subscription("s1", "prod_ember")]
		);
		await purgeAccount(polar, user.id, user.email, PRODUCTS);
		expect(deleted).toEqual(["p1"]);
		expect(revoked).toEqual([]);
		expect(await userExists(user.id)).toBeNull();
	});

	itMongo(
		"stays when another product's subscription runs on it; Alchemy's own end",
		async () => {
			const user = await createUser("bea");
			const { deleted, polar, revoked } = fakePurgePolar(
				[
					{
						createdAt: new Date(),
						email: user.email,
						externalId: user.id,
						id: "p1",
					},
				],
				[subscription("s1", "prod_ember"), subscription("s2", "prod_other")]
			);
			await purgeAccount(polar, user.id, user.email, PRODUCTS);
			expect(deleted).toEqual([]);
			expect(revoked).toEqual(["s1"]);
			// The account itself is gone all the same.
			expect(await userExists(user.id)).toBeNull();
		}
	);

	itMongo(
		"goes when sign-up made it and it still lacks the account id",
		async () => {
			const user = await createUser("cy");
			const { deleted, polar } = fakePurgePolar([
				{
					createdAt: new Date(),
					email: user.email,
					externalId: null,
					id: "p1",
					metadata: { ...ALCHEMY_CUSTOMER_METADATA },
				},
			]);
			await purgeAccount(polar, user.id, user.email, PRODUCTS);
			expect(deleted).toEqual(["p1"]);
		}
	);

	itMongo(
		"goes when it was made with the account, without a mark",
		async () => {
			const user = await createUser("kit");
			const { deleted, polar } = fakePurgePolar([
				{
					createdAt: new Date(),
					email: user.email,
					externalId: null,
					id: "p1",
				},
			]);
			await purgeAccount(polar, user.id, user.email, PRODUCTS);
			expect(deleted).toEqual(["p1"]);
		}
	);

	itMongo("stays when it has no mark and came later", async () => {
		const user = await createUser("ned");
		const { deleted, polar } = fakePurgePolar([
			{
				createdAt: new Date(Date.now() + 3_600_000),
				email: user.email,
				externalId: null,
				id: "p1",
			},
		]);
		await purgeAccount(polar, user.id, user.email, PRODUCTS);
		expect(deleted).toEqual([]);
	});

	itMongo("stays when another product sold something on it", async () => {
		const user = await createUser("fay");
		const { deleted, polar } = fakePurgePolar(
			[
				{
					createdAt: new Date(),
					email: user.email,
					externalId: user.id,
					id: "p1",
				},
			],
			[],
			["prod_ember", "prod_other"]
		);
		await purgeAccount(polar, user.id, user.email, PRODUCTS);
		expect(deleted).toEqual([]);
	});

	itMongo(
		"goes when a subscription for its own server has a product no longer sold",
		async () => {
			const user = await createUser("ivy");
			const server = await createGameServer(user.id);
			const { deleted, polar, revoked } = fakePurgePolar(
				[
					{
						createdAt: new Date(),
						email: user.email,
						externalId: user.id,
						id: "p1",
					},
				],
				[
					subscription("s1", "prod_retired", {
						serverId: server._id.toString(),
					}),
				]
			);
			await purgeAccount(polar, user.id, user.email, PRODUCTS);
			expect(deleted).toEqual(["p1"]);
			expect(revoked).toEqual([]);
		}
	);

	itMongo(
		"stays when it pays for another account's server; only its own end",
		async () => {
			const user = await createUser("jon");
			const partner = await createUser("kim");
			const own = await createGameServer(user.id);
			const sold = await createGameServer(partner.id, {
				billing: { subscriptionId: "s2" },
			});
			const unpaid = await createGameServer(partner.id, {
				partner: { customerEmail: user.email },
			});
			const { deleted, polar, revoked } = fakePurgePolar(
				[
					{
						createdAt: new Date(),
						email: user.email,
						externalId: user.id,
						id: "p1",
					},
				],
				[
					subscription("s1", "prod_ember", { serverId: own._id.toString() }),
					subscription("s2", "prod_ember", { serverId: sold._id.toString() }),
					subscription("s3", "prod_ember", {
						serverId: unpaid._id.toString(),
					}),
				]
			);
			await purgeAccount(polar, user.id, user.email, PRODUCTS);
			expect(deleted).toEqual([]);
			expect(revoked).toEqual(["s1"]);
			expect(await userExists(user.id)).toBeNull();
			expect(await userExists(partner.id)).not.toBeNull();
		}
	);

	itMongo("goes when its server has moved to another account", async () => {
		const user = await createUser("lou");
		const next = await createUser("max");
		const moved = await createGameServer(next.id, {
			billing: { subscriptionId: "s9" },
		});
		const { deleted, polar } = fakePurgePolar(
			[
				{
					createdAt: new Date(),
					email: user.email,
					externalId: user.id,
					id: "p1",
				},
			],
			[subscription("s1", "prod_ember", { serverId: moved._id.toString() })]
		);
		await purgeAccount(polar, user.id, user.email, PRODUCTS);
		expect(deleted).toEqual(["p1"]);
	});

	itMongo("stays while something runs that is not known", async () => {
		const user = await createUser("gus");
		const { deleted, polar, revoked } = fakePurgePolar(
			[
				{
					createdAt: new Date(),
					email: user.email,
					externalId: user.id,
					id: "p1",
				},
			],
			[subscription("s1", "prod_ember")]
		);
		// No products configured: nothing says whose subscription it is.
		await purgeAccount(polar, user.id, user.email);
		expect(deleted).toEqual([]);
		expect(revoked).toEqual([]);
	});

	itMongo("stays when it has the account id but is older", async () => {
		const user = await createUser("hal");
		const { deleted, polar } = fakePurgePolar([
			{
				createdAt: new Date(Date.now() - 86_400_000),
				email: user.email,
				externalId: user.id,
				id: "p1",
			},
		]);
		await purgeAccount(polar, user.id, user.email, PRODUCTS);
		expect(deleted).toEqual([]);
	});

	itMongo("stays when it is older than the account", async () => {
		const user = await createUser("dee");
		await PolarCustomerLink.create({ accountId: user.id, customerId: "p1" });
		const { deleted, polar } = fakePurgePolar([
			{
				createdAt: new Date(Date.now() - 86_400_000),
				email: user.email,
				externalId: null,
				id: "p1",
			},
		]);
		await purgeAccount(polar, user.id, user.email, PRODUCTS);
		expect(deleted).toEqual([]);
		expect(await PolarCustomerLink.countDocuments({})).toBe(0);
	});
});
