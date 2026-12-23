import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import {
	type AccountDto,
	type AccountExportDto,
	AccountExportDtoSchema,
} from "@alchemy/shared/api";
import mongoose from "mongoose";

import { createTestApp, createUser } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/** #120: the zone an account sees times in. */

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
		await mongoose.connection.collection("user").deleteMany({});
	}
});

const itMongo = mongoTest(() => mongo);

const json = async <T>(response: Response): Promise<T> =>
	(await response.json()) as T;

describe("the account's time zone", () => {
	itMongo("is Auto until one is picked, and goes back to Auto", async () => {
		const { request } = createTestApp();
		const user = await createUser("traveller");
		const other = await createUser("neighbour");
		const read = async (who: typeof user) =>
			(await json<AccountDto>(await request(who, "GET", "/api/account")))
				.timeZone;
		expect(await read(user)).toBeNull();

		const saved = await request(user, "PATCH", "/api/account", {
			timeZone: "Asia/Tokyo",
		});
		expect(saved.status).toBe(200);
		expect((await json<AccountDto>(saved)).timeZone).toBe("Asia/Tokyo");
		expect(await read(user)).toBe("Asia/Tokyo");
		expect(await read(other)).toBeNull();

		const exported = AccountExportDtoSchema.parse(
			await json<AccountExportDto>(
				await request(user, "GET", "/api/account/export")
			)
		);
		expect(exported.account.timeZone).toBe("Asia/Tokyo");

		await request(user, "PATCH", "/api/account", { timeZone: null });
		expect(await read(user)).toBeNull();
	});

	itMongo("refuses a zone that does not exist", async () => {
		const { request } = createTestApp();
		const user = await createUser("lost");
		for (const body of [{ timeZone: "Mars/Olympus" }, {}]) {
			const refused = await request(user, "PATCH", "/api/account", body);
			expect(refused.status).toBe(400);
		}
		expect(
			(await json<AccountDto>(await request(user, "GET", "/api/account")))
				.timeZone
		).toBeNull();
	});
});
