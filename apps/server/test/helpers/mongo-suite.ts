import { afterAll, beforeAll, beforeEach } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import mongoose from "mongoose";
import { mongoTest, startTestMongo, type TestMongo } from "./mongo";

/** A mongoose model, or anything else whose documents a test clears. */
interface Clearable {
	deleteMany: (filter: Record<string, never>) => PromiseLike<unknown>;
}

interface MongoSuiteOptions {
	/** Raw collections without a model (for example better-auth's "user"). */
	collections?: string[];
	/** Models whose documents are deleted before every test. */
	models: Clearable[];
}

/**
 * Register the hooks of a MongoDB-backed test file: start a throwaway mongod
 * and connect before all tests, empty the given models and collections
 * before each test, disconnect and stop after all. Returns the file's
 * `itMongo`, which skips its cases when no mongod is available.
 */
export function registerMongoSuite({
	collections = [],
	models,
}: MongoSuiteOptions) {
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
	}, 60_000);

	beforeEach(async () => {
		if (mongo) {
			await Promise.all([
				...models.map((model) => model.deleteMany({})),
				...collections.map((name) =>
					mongoose.connection.collection(name).deleteMany({})
				),
			]);
		}
	});

	return mongoTest(() => mongo);
}
