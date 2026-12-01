import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { closeDb, createDb } from "@alchemy/db";
import mongoose from "mongoose";

import {
	type DroppableDb,
	dropWaitlistCollection,
	WAITLIST_COLLECTION,
} from "../src/migrations/drop-waitlist";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

let mongo: TestMongo | null = null;

beforeAll(async () => {
	mongo = await startTestMongo();
	if (mongo) {
		await createDb({ DATABASE_URL: mongo.uri });
	}
}, 300_000);

afterAll(async () => {
	if (mongo) {
		await closeDb();
		await mongo.stop();
	}
});

const itMongo = mongoTest(() => mongo);

/** An in-memory database with the given collections; drops are recorded. */
function memoryDb(
	collections: string[],
	dropError?: unknown
): DroppableDb & { dropped: string[] } {
	const dropped: string[] = [];
	return {
		dropCollection: (name) => {
			if (dropError) {
				return Promise.reject(dropError);
			}
			dropped.push(name);
			collections.splice(collections.indexOf(name), 1);
			return Promise.resolve(true);
		},
		dropped,
		listCollections: (filter) => ({
			toArray: () =>
				Promise.resolve(
					collections
						.filter((name) => name === filter.name)
						.map((name) => ({ name }))
				),
		}),
	};
}

describe("drop the old waitlist collection (startup migration)", () => {
	test("drops only that collection, once", async () => {
		const db = memoryDb([WAITLIST_COLLECTION, "game_servers"]);
		expect(await dropWaitlistCollection(db)).toBe(true);
		expect(db.dropped).toEqual([WAITLIST_COLLECTION]);
		expect(await dropWaitlistCollection(db)).toBe(false);
		expect(db.dropped).toEqual([WAITLIST_COLLECTION]);
	});

	test("a database without it is left alone", async () => {
		const db = memoryDb(["game_servers"]);
		expect(await dropWaitlistCollection(db)).toBe(false);
		expect(db.dropped).toEqual([]);
	});

	test("another instance dropping it first is not an error; other errors are", async () => {
		const raced = memoryDb([WAITLIST_COLLECTION], { code: 26 });
		expect(await dropWaitlistCollection(raced)).toBe(false);
		const denied = memoryDb([WAITLIST_COLLECTION], new Error("not authorized"));
		await expect(dropWaitlistCollection(denied)).rejects.toThrow(
			"not authorized"
		);
	});

	test("refuses to run without a connection", async () => {
		await expect(dropWaitlistCollection(undefined)).rejects.toThrow(
			"MongoDB is not connected"
		);
	});

	itMongo("drops the real collection and its emails, once", async () => {
		const { db } = mongoose.connection;
		await db
			?.collection(WAITLIST_COLLECTION)
			.insertOne({ email: "waiting@x.test", location: "sin" });
		expect(await dropWaitlistCollection()).toBe(true);
		const left = await db
			?.listCollections({ name: WAITLIST_COLLECTION })
			.toArray();
		expect(left).toEqual([]);
		expect(await dropWaitlistCollection()).toBe(false);
	});
});
