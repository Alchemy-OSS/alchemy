import { describe, expect } from "bun:test";
import { ALCHEMY_CUSTOMER_METADATA } from "@alchemy/auth/lib/payments";
import { toObjectId } from "@alchemy/db/ids";
import { PolarCustomerLink } from "@alchemy/db/models/polar-customer-link.model";
import mongoose from "mongoose";

import { purgeAccount } from "../src/services/account-purge";
import { createUser } from "./helpers/app";
import {
	type FakeSubscription,
	fakePurgePolar,
} from "./helpers/fake-purge-polar";
import { registerMongoSuite } from "./helpers/mongo-suite";

/** #89 M7: what happens to the Polar customer when its account is deleted. */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [PolarCustomerLink],
});

const PRODUCTS = { ember: "prod_ember" };

function subscription(id: string, productId: string): FakeSubscription {
	return { id, metadata: {}, productId, status: "active" };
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
