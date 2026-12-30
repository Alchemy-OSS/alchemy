import { describe, expect, spyOn, test } from "bun:test";
import { toObjectId } from "@alchemy/db/ids";
import { AccountDeletion } from "@alchemy/db/models/account-deletion.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { SftpCredential } from "@alchemy/db/models/sftp-credential.model";
import type { CreateApiKeyResponse } from "@alchemy/shared/api-keys";
import mongoose from "mongoose";

import { needsFreshSession } from "../src/services/session";
import {
	createGameServer,
	createTestApp,
	createUser,
	TEST_SESSION_HEADER,
	type TestUser,
} from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * #192: asking for the deletion of an account a second time finishes what
 * the first try left behind, and a try that could not finish says so.
 */

const itMongo = registerMongoSuite({
	collections: ["user", "session", "apikey"],
	models: [AccountDeletion, GameServer, ServerMember, SftpCredential],
});

const DAY = 24 * 60 * 60_000;

type TestApp = ReturnType<typeof createTestApp>;

/** An account with everything that lets it act; the asking session's id. */
async function accountWithAccess(app: TestApp, user: TestUser) {
	const friend = await createUser(`friend-of-${user.name}`);
	const server = await createGameServer(friend.id);
	await ServerMember.create({
		invitedBy: friend.id,
		permissions: ["power"],
		serverId: server._id,
		userId: user.id,
	});
	await SftpCredential.create({
		passwordHash: "hash",
		sftpId: user.id.slice(-10),
		userId: user.id,
	});
	const created = await app.request(user, "POST", "/api/account/api-keys", {
		name: "script",
		scope: { permissions: ["power"], serverIds: "*" },
	});
	const { key } = (await created.json()) as CreateApiKeyResponse;
	const asking = new mongoose.Types.ObjectId();
	await mongoose.connection.collection("session").insertMany([
		{ _id: asking, userId: toObjectId(user.id) },
		{ _id: new mongoose.Types.ObjectId(), userId: toObjectId(user.id) },
	]);
	return { asking: asking.toString(), key };
}

/** What is left of the access of an account. */
async function accessLeft(user: TestUser) {
	const sessions = await mongoose.connection
		.collection("session")
		.find({ userId: toObjectId(user.id) })
		.toArray();
	return {
		keys: await mongoose.connection
			.collection("apikey")
			.countDocuments({ name: "script" }),
		memberships: await ServerMember.countDocuments({ userId: user.id }),
		sessions: sessions.map((session) => session._id.toString()),
		sftp: await SftpCredential.countDocuments({ userId: user.id }),
	};
}

const askDeletion = (
	app: TestApp,
	user: TestUser,
	session: string,
	confirmEmail = user.email
) =>
	app.request(
		user,
		"POST",
		"/api/account/deletion",
		{ confirmEmail },
		{ [TEST_SESSION_HEADER]: session }
	);

const down = () => Promise.reject(new Error("mongo blip"));

describe("a second try to delete an account (#192)", () => {
	itMongo("a try that could not finish says so, the next does", async () => {
		const app = createTestApp();
		const user = await createUser("retrying");
		const { asking } = await accountWithAccess(app, user);
		const sftp = spyOn(app.deps.sftp, "remove").mockImplementationOnce(down);
		const keys = spyOn(app.deps.apiKeys, "list").mockImplementationOnce(down);
		const members = spyOn(ServerMember, "deleteMany").mockImplementationOnce(
			() => {
				throw new Error("mongo blip");
			}
		);
		let first: Response;
		try {
			first = await askDeletion(app, user, asking);
		} finally {
			sftp.mockRestore();
			keys.mockRestore();
			members.mockRestore();
		}
		expect(first.status).toBe(503);
		expect(first.headers.get("retry-after")).toBe("5");
		const body = (await first.json()) as {
			error: { code: string; message: string };
		};
		expect(body.error.code).toBe("unavailable");
		expect(body.error.message).toContain("scheduled for deletion");
		// The failed steps did not stop the one after them.
		expect(await accessLeft(user)).toEqual({
			keys: 1,
			memberships: 1,
			sessions: [asking],
			sftp: 1,
		});
		const scheduled = await AccountDeletion.findOne({ userId: user.id }).lean();

		const second = await askDeletion(app, user, asking);
		expect(second.status).toBe(200);
		expect(await second.json()).toMatchObject({
			purgeAt: scheduled?.purgeAt.toISOString(),
			requestedAt: scheduled?.requestedAt.toISOString(),
			state: "scheduled",
		});
		expect(await accessLeft(user)).toEqual({
			keys: 0,
			memberships: 0,
			sessions: [asking],
			sftp: 0,
		});
		expect(await AccountDeletion.countDocuments({ userId: user.id })).toBe(1);
	});

	itMongo("finishes a first try that broke off after the date", async () => {
		const app = createTestApp();
		const user = await createUser("broken-off");
		const { asking, key } = await accountWithAccess(app, user);
		const requestedAt = new Date(Date.now() - DAY);
		await AccountDeletion.create({
			email: user.email,
			purgeAt: new Date(Date.now() + DAY),
			requestedAt,
			userId: user.id,
		});
		const wrong = await askDeletion(app, user, asking, "else@example.test");
		expect(wrong.status).toBe(400);
		expect((await accessLeft(user)).keys).toBe(1);

		const second = await askDeletion(app, user, asking);
		expect(second.status).toBe(200);
		expect(await second.json()).toMatchObject({
			requestedAt: requestedAt.toISOString(),
		});
		expect(await accessLeft(user)).toEqual({
			keys: 0,
			memberships: 0,
			sessions: [asking],
			sftp: 0,
		});
		const withKey = await app.request(null, "GET", "/api/servers", undefined, {
			authorization: `Bearer ${key}`,
		});
		expect(withKey.status).toBe(401);
	});

	itMongo("two tries at the same time both succeed", async () => {
		const app = createTestApp();
		const user = await createUser("double-click");
		const { asking } = await accountWithAccess(app, user);
		const answers = await Promise.all([
			askDeletion(app, user, asking),
			askDeletion(app, user, asking),
		]);
		expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
		expect((await accessLeft(user)).keys).toBe(0);
		expect(await AccountDeletion.countDocuments({ userId: user.id })).toBe(1);
	});
});

describe("routes that never run on a cached session (#191)", () => {
	test("removing a key, the SFTP password or a deletion asks afresh", () => {
		for (const path of [
			"/api/account/deletion",
			"/api/account/api-keys/k_1",
			"/api/account/api-keys/k_1/",
			"/api/account/sftp",
		]) {
			expect([path, needsFreshSession("DELETE", path)]).toEqual([path, true]);
		}
		expect(needsFreshSession("GET", "/api/account/api-keys")).toBe(false);
	});
});
