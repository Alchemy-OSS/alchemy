import { describe, expect } from "bun:test";
import { ClientError } from "@alchemy/db/models/client-error.model";
import mongoose from "mongoose";
import { storeClientError } from "../src/routes/client-errors";
import { registerMongoSuite } from "./helpers/mongo-suite";

const itMongo = registerMongoSuite({ models: [ClientError] });

describe("client error reports are kept (#98)", () => {
	itMongo("a signed-in report can be found by its error id", async () => {
		await storeClientError({
			build: "bb287746de53",
			errorId: "e66616d7",
			kind: "boundary",
			message: "Cannot read properties of undefined",
			page: "https://alchemy.titan.tf/deploy",
			stack: "x".repeat(10_000),
			userId: "user-1",
		});
		const stored = await ClientError.findOne({ errorId: "e66616d7" }).lean();
		expect(stored?.userId).toBe("user-1");
		expect(stored?.page).toBe("https://alchemy.titan.tf/deploy");
		expect(stored?.build).toBe("bb287746de53");
		expect(stored?.stack?.length).toBe(4000);
		expect(stored?.at).toBeInstanceOf(Date);
	});

	itMongo("the collection expires reports after 30 days", async () => {
		await ClientError.syncIndexes();
		const indexes = await ClientError.collection.indexes();
		const ttl = indexes.find((index) => index.key.at === 1);
		expect(ttl?.expireAfterSeconds).toBe(30 * 24 * 60 * 60);
		expect(indexes.some((index) => index.key.errorId === 1)).toBe(true);
	});

	itMongo("nothing is written without a database connection", async () => {
		const state = mongoose.connection.readyState;
		Object.defineProperty(mongoose.connection, "readyState", {
			configurable: true,
			get: () => mongoose.ConnectionStates.disconnected,
		});
		try {
			await storeClientError({
				errorId: "offline1",
				kind: "boundary",
				userId: "user-1",
			});
		} finally {
			Reflect.deleteProperty(mongoose.connection, "readyState");
		}
		expect(mongoose.connection.readyState).toBe(state);
		expect(await ClientError.countDocuments({ errorId: "offline1" })).toBe(0);
	});
});
