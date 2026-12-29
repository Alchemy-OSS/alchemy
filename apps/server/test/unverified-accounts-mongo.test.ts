import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";

import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { PolarCustomerLink } from "@alchemy/db/models/polar-customer-link.model";
import mongoose from "mongoose";

import type { EmailTransport } from "../src/lib/email";
import {
	deleteStaleUnverifiedAccounts,
	UNVERIFIED_ACCOUNT_TTL_MS,
	type UnverifiedCleanupPolar,
	verificationRequired,
} from "../src/services/unverified-accounts";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/** #87: unverified accounts that hold nothing are deleted after 48 hours. */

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

const COLLECTIONS = [
	"user",
	"session",
	"account",
	"verification",
	"passkey",
	"polar_customer_links",
];

beforeEach(async () => {
	if (mongo) {
		await Promise.all(
			COLLECTIONS.map((name) =>
				mongoose.connection.collection(name).deleteMany({})
			)
		);
		await GameServer.deleteMany({});
	}
});

const itMongo = mongoTest(() => mongo);

const NOW = new Date("2026-12-19T12:00:00Z");
const OLD = new Date(NOW.getTime() - UNVERIFIED_ACCOUNT_TTL_MS - 60_000);
const RECENT = new Date(NOW.getTime() - 60_000);

async function insertUser(
	fields: { createdAt?: Date; emailVerified?: boolean; updatedAt?: Date } = {}
): Promise<string> {
	const _id = new mongoose.Types.ObjectId();
	await mongoose.connection.collection("user").insertOne({
		_id,
		createdAt: fields.createdAt ?? OLD,
		email: `${_id.toString()}@example.test`,
		emailVerified: fields.emailVerified ?? false,
		name: "Ada",
		updatedAt: fields.updatedAt ?? fields.createdAt ?? OLD,
	});
	await mongoose.connection.collection("account").insertOne({
		accountId: _id.toString(),
		password: "hash",
		providerId: "credential",
		userId: _id,
	});
	await mongoose.connection.collection("verification").insertOne({
		identifier: "reset-password:x",
		value: _id.toString(),
	});
	return _id.toString();
}

async function userExists(userId: string): Promise<boolean> {
	return (
		(await mongoose.connection
			.collection("user")
			.countDocuments({ _id: new mongoose.Types.ObjectId(userId) })) > 0
	);
}

interface FakePolar {
	deleted: string[];
	polar: UnverifiedCleanupPolar;
}

function fakePolar(
	billed: Set<string> = new Set(),
	failing: Set<string> = new Set()
): FakePolar {
	const deleted: string[] = [];
	const page = (id: string) => {
		if (failing.has(id)) {
			return Promise.reject(new Error("polar down"));
		}
		return Promise.resolve({
			result: { items: billed.has(id) ? [{ id: "order" }] : [] },
		});
	};
	const polar = {
		customers: {
			delete: ({ id }: { id: string }) => {
				deleted.push(id);
				return Promise.resolve();
			},
			// Sign-up made it with the account; its Polar id is the account's here.
			getExternal: ({ externalId }: { externalId: string }) =>
				Promise.resolve({
					createdAt: OLD,
					externalId,
					id: externalId,
					metadata: {},
				}),
		},
		orders: {
			list: ({ customerId }: { customerId: string }) => page(customerId),
		},
		subscriptions: {
			list: () => Promise.resolve({ result: { items: [] } }),
		},
	} as unknown as UnverifiedCleanupPolar;
	return { deleted, polar };
}

describe("unverified account cleanup (mongo)", () => {
	itMongo(
		"deletes an empty unverified account older than 48 hours",
		async () => {
			const userId = await insertUser();
			const { deleted, polar } = fakePolar();
			expect(await deleteStaleUnverifiedAccounts({ polar }, NOW)).toBe(1);
			expect(await userExists(userId)).toBe(false);
			const db = mongoose.connection;
			const objectId = new mongoose.Types.ObjectId(userId);
			expect(
				await db.collection("account").countDocuments({ userId: objectId })
			).toBe(0);
			expect(
				await db.collection("verification").countDocuments({ value: userId })
			).toBe(0);
			// The empty Polar customer made at sign-up goes with it.
			expect(deleted).toEqual([userId]);
		}
	);

	itMongo("keeps recent, recently updated and verified accounts", async () => {
		const recent = await insertUser({ createdAt: RECENT });
		const touched = await insertUser({ createdAt: OLD, updatedAt: RECENT });
		const verified = await insertUser({ emailVerified: true });
		const { deleted, polar } = fakePolar();
		expect(await deleteStaleUnverifiedAccounts({ polar }, NOW)).toBe(0);
		for (const userId of [recent, touched, verified]) {
			expect(await userExists(userId)).toBe(true);
		}
		expect(deleted).toEqual([]);
	});

	itMongo(
		"keeps accounts with a server, a Polar link or a live session",
		async () => {
			const withServer = await insertUser();
			await GameServer.collection.insertOne({ userId: withServer });
			const linked = await insertUser();
			await PolarCustomerLink.collection.insertOne({
				accountId: linked,
				createdAt: OLD,
				customerId: "cus_other",
			});
			const signedIn = await insertUser();
			await mongoose.connection.collection("session").insertOne({
				expiresAt: new Date(NOW.getTime() + 3_600_000),
				token: "live",
				userId: new mongoose.Types.ObjectId(signedIn),
			});
			const { deleted, polar } = fakePolar();
			expect(await deleteStaleUnverifiedAccounts({ polar }, NOW)).toBe(0);
			for (const userId of [withServer, linked, signedIn]) {
				expect(await userExists(userId)).toBe(true);
			}
			expect(deleted).toEqual([]);
		}
	);

	itMongo(
		"keeps accounts billed in Polar, or when Polar cannot answer",
		async () => {
			const billed = await insertUser();
			const unknown = await insertUser();
			const empty = await insertUser();
			const { deleted, polar } = fakePolar(
				new Set([billed]),
				new Set([unknown])
			);
			expect(await deleteStaleUnverifiedAccounts({ polar }, NOW)).toBe(1);
			expect(await userExists(billed)).toBe(true);
			expect(await userExists(unknown)).toBe(true);
			expect(await userExists(empty)).toBe(false);
			expect(deleted).toEqual([empty]);
		}
	);

	itMongo("works without Polar", async () => {
		const userId = await insertUser();
		expect(await deleteStaleUnverifiedAccounts({ polar: null }, NOW)).toBe(1);
		expect(await userExists(userId)).toBe(false);
	});
});

describe("unverified account cleanup gate", () => {
	test("runs only where sign-in needs a verified address", () => {
		const transport = {} as EmailTransport;
		expect(verificationRequired(null, "test")).toBe(false);
		expect(verificationRequired(transport, "test")).toBe(true);
		expect(verificationRequired(transport, "production")).toBe(true);
		// Development logs the link instead of mailing it, and requires it.
		expect(verificationRequired(null, "development")).toBe(true);
	});
});
