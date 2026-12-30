import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import type { AccountAuditResponse } from "@alchemy/shared/account-security";
import mongoose from "mongoose";

import { createTestApp, createUser, type TestUser } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/** #273: paging through entries of the same millisecond. */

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
		await ActivityLog.deleteMany({});
	}
});

const itMongo = mongoTest(() => mongo);

/** Two days ago: the collection drops entries after 90 days. */
const BASE_MS = Math.floor(Date.now() / 1000) * 1000 - 2 * 86_400_000;
const at = (ms: number) => new Date(BASE_MS + ms);

type TestApp = ReturnType<typeof createTestApp>;

/** One entry per name; `message` tells them apart. */
async function writeEntries(
	user: TestUser,
	entries: readonly (readonly [message: string, createdAt: Date])[]
) {
	for (const [message, createdAt] of entries) {
		await ActivityLog.create({
			createdAt,
			message,
			serverId: null,
			type: "account.sign_in",
			userId: user.id,
		});
	}
}

async function readPage(t: TestApp, user: TestUser, query: string) {
	const response = await t.request(
		user,
		"GET",
		`/api/account/audit?limit=2${query}`
	);
	expect(response.status).toBe(200);
	return (await response.json()) as AccountAuditResponse;
}

/** The messages of every page, as "Load older entries" reads them. */
async function readAll(t: TestApp, user: TestUser): Promise<string[]> {
	const messages: string[] = [];
	let query = "";
	for (let page = 0; page < 10; page += 1) {
		const { entries, nextCursor } = await readPage(t, user, query);
		messages.push(...entries.map((entry) => entry.message));
		if (nextCursor === null) {
			return messages;
		}
		query = `&before=${encodeURIComponent(nextCursor)}`;
	}
	throw new Error("The audit log never ends");
}

describe("audit log paging (#273)", () => {
	itMongo("shows every entry once, also with equal times", async () => {
		const t = createTestApp();
		const ada = await createUser("ada");
		await writeEntries(ada, [
			["oldest", at(0)],
			["same 1", at(5)],
			["same 2", at(5)],
			["same 3", at(5)],
			["same 4", at(5)],
			["same 5", at(5)],
			["newest", at(9)],
		]);
		expect(await readAll(t, ada)).toEqual([
			"newest",
			"same 5",
			"same 4",
			"same 3",
			"same 2",
			"same 1",
			"oldest",
		]);
	});

	itMongo("goes by the time, not by the order of storing", async () => {
		const t = createTestApp();
		const ada = await createUser("ada");
		await writeEntries(ada, [
			["third", at(3)],
			["first", at(1)],
			["fourth", at(4)],
			["second", at(2)],
		]);
		expect(await readAll(t, ada)).toEqual([
			"fourth",
			"third",
			"second",
			"first",
		]);
	});

	itMongo("an old link with the time alone still works", async () => {
		const t = createTestApp();
		const ada = await createUser("ada");
		await writeEntries(ada, [
			["older", at(1)],
			["at that time", at(2)],
			["newer", at(3)],
		]);
		const { entries, nextCursor } = await readPage(
			t,
			ada,
			`&before=${encodeURIComponent(at(2).toISOString())}`
		);
		expect(entries.map((entry) => entry.message)).toEqual(["older"]);
		expect(nextCursor).toBeNull();
	});

	itMongo("the CSV goes on after the same cursor", async () => {
		const t = createTestApp();
		const ada = await createUser("ada");
		await writeEntries(ada, [
			["row one", at(5)],
			["row two", at(5)],
			["row three", at(5)],
		]);
		const { nextCursor } = await readPage(t, ada, "");
		const response = await t.request(
			ada,
			"GET",
			`/api/account/audit?format=csv&before=${encodeURIComponent(nextCursor ?? "")}`
		);
		const csv = await response.text();
		expect(csv).toContain("row one");
		expect(csv).not.toContain("row two");
		expect(csv).not.toContain("row three");
	});

	itMongo("refuses a cursor that is neither form", async () => {
		const t = createTestApp();
		const ada = await createUser("ada");
		const response = await t.request(
			ada,
			"GET",
			"/api/account/audit?before=yesterday"
		);
		expect(response.status).toBe(400);
	});
});
