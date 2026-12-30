import { describe, expect, spyOn } from "bun:test";
import { toObjectId } from "@alchemy/db/ids";
import { AccountDeletion } from "@alchemy/db/models/account-deletion.model";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { NotificationChannel } from "@alchemy/db/models/notification-channel.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { SftpCredential } from "@alchemy/db/models/sftp-credential.model";
import mongoose from "mongoose";

import { finishAccountCleanups } from "../src/services/account-access";
import {
	createGameServer,
	createTestApp,
	createUser,
	TEST_SESSION_HEADER,
	type TestUser,
} from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * #224: the maintenance sweep removes the access that a request for the
 * deletion of an account left behind, but never that of an account whose
 * deletion was canceled.
 */

const itMongo = registerMongoSuite({
	collections: ["user", "session", "apikey"],
	models: [
		AccountDeletion,
		ActivityLog,
		GameServer,
		NotificationChannel,
		ServerMember,
		SftpCredential,
	],
});

const DAY = 24 * 60 * 60_000;

type TestApp = ReturnType<typeof createTestApp>;

async function addSession(user: TestUser, createdAt: Date): Promise<string> {
	const _id = new mongoose.Types.ObjectId();
	await mongoose.connection
		.collection("session")
		.insertOne({ _id, createdAt, userId: toObjectId(user.id) });
	return _id.toString();
}

/** A member of a friend's server with a key, SFTP and two sessions. */
async function accountWithAccess(app: TestApp, name: string) {
	const user = await createUser(name);
	const friend = await createUser(`friend-of-${name}`);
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
	expect(created.status).toBeLessThan(300);
	const earlier = new Date(Date.now() - DAY);
	const asking = await addSession(user, earlier);
	await addSession(user, earlier);
	return { asking, serverId: server._id.toString(), user };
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
		sessions: sessions.map((session) => session._id.toString()).sort(),
		sftp: await SftpCredential.countDocuments({ userId: user.id }),
	};
}

const down = () => Promise.reject(new Error("mongo blip"));

/** A request for deletion that removes everything but the SFTP and the keys. */
async function askWithFailures(app: TestApp, user: TestUser, session: string) {
	const sftp = spyOn(app.deps.sftp, "remove").mockImplementationOnce(down);
	const keys = spyOn(app.deps.apiKeys, "list").mockImplementationOnce(down);
	try {
		return await app.request(
			user,
			"POST",
			"/api/account/deletion",
			{ confirmEmail: user.email },
			{ [TEST_SESSION_HEADER]: session }
		);
	} finally {
		sftp.mockRestore();
		keys.mockRestore();
	}
}

const deletionOf = (user: TestUser) =>
	AccountDeletion.findOne({ userId: user.id }).lean().exec();

describe("access a request for deletion left behind (#224)", () => {
	itMongo("the sweep removes it", async () => {
		const app = createTestApp();
		const { asking, user } = await accountWithAccess(app, "left-behind");
		expect((await askWithFailures(app, user, asking)).status).toBe(503);
		expect(await accessLeft(user)).toEqual({
			keys: 1,
			memberships: 0,
			sessions: [asking],
			sftp: 1,
		});
		expect((await deletionOf(user))?.pendingCleanup?.keepSessionId).toBe(
			asking
		);
		// Signed in again to look at the deletion: that session stays.
		const later = await addSession(user, new Date(Date.now() + 1000));

		expect(await finishAccountCleanups(app.deps)).toBe(1);
		expect(await accessLeft(user)).toEqual({
			keys: 0,
			memberships: 0,
			sessions: [asking, later].sort(),
			sftp: 0,
		});
		const deletion = await deletionOf(user);
		expect(deletion?.pendingCleanup).toBeNull();
		expect(deletion?.status).toBe("scheduled");
		// Nothing is left to do for the next sweep.
		expect(await finishAccountCleanups(app.deps)).toBe(0);
	});

	itMongo("a sweep that fails too leaves it to the next one", async () => {
		const app = createTestApp();
		const { asking, user } = await accountWithAccess(app, "failing-twice");
		await askWithFailures(app, user, asking);
		const sftp = spyOn(app.deps.sftp, "remove").mockImplementationOnce(down);
		try {
			expect(await finishAccountCleanups(app.deps)).toBe(0);
		} finally {
			sftp.mockRestore();
		}
		expect(await accessLeft(user)).toMatchObject({ keys: 0, sftp: 1 });
		expect(await finishAccountCleanups(app.deps)).toBe(1);
		expect(await accessLeft(user)).toMatchObject({ keys: 0, sftp: 0 });
	});

	itMongo("the shared server says once that the member left", async () => {
		const app = createTestApp();
		const { asking, serverId, user } = await accountWithAccess(app, "leaver");
		expect((await askWithFailures(app, user, asking)).status).toBe(503);
		const entries = () =>
			ActivityLog.find({ serverId, type: "members.left" }).lean().exec();
		const [entry, ...more] = await entries();
		expect(more).toEqual([]);
		expect(entry).toMatchObject({
			message: `${user.email} left the server`,
			metadata: { memberUserId: user.id, reason: "account_deleted" },
			userId: user.id,
		});
		expect(await finishAccountCleanups(app.deps)).toBe(1);
		expect(await entries()).toHaveLength(1);
	});

	itMongo("a request that finished leaves nothing to the sweep", async () => {
		const app = createTestApp();
		const { asking, user } = await accountWithAccess(app, "finished");
		const answer = await app.request(
			user,
			"POST",
			"/api/account/deletion",
			{ confirmEmail: user.email },
			{ [TEST_SESSION_HEADER]: asking }
		);
		expect(answer.status).toBe(200);
		expect((await deletionOf(user))?.pendingCleanup).toBeNull();
		expect(await finishAccountCleanups(app.deps)).toBe(0);
	});
});

describe("a canceled deletion takes no access away (#224)", () => {
	itMongo("the sweep leaves the account alone", async () => {
		const app = createTestApp();
		const { asking, user } = await accountWithAccess(app, "changed-mind");
		await askWithFailures(app, user, asking);
		const canceled = await app.request(user, "DELETE", "/api/account/deletion");
		expect(canceled.status).toBe(200);
		const before = await accessLeft(user);
		expect(before).toMatchObject({ keys: 1, sftp: 1 });

		expect(await finishAccountCleanups(app.deps)).toBe(0);
		expect(await accessLeft(user)).toEqual(before);
		expect((await deletionOf(user))?.pendingCleanup).toBeNull();
	});

	itMongo("canceled during a sweep, the rest stays", async () => {
		const app = createTestApp();
		const { asking, user } = await accountWithAccess(app, "just-in-time");
		await askWithFailures(app, user, asking);
		const other = await addSession(user, new Date(Date.now() - DAY));
		// The person cancels while the first credential is being removed.
		const sftp = spyOn(app.deps.sftp, "remove").mockImplementationOnce(
			async () => {
				await app.request(user, "DELETE", "/api/account/deletion");
			}
		);
		try {
			await finishAccountCleanups(app.deps);
		} finally {
			sftp.mockRestore();
		}
		expect(await accessLeft(user)).toMatchObject({
			keys: 1,
			sessions: [asking, other].sort(),
			sftp: 1,
		});
		expect((await deletionOf(user))?.status).toBe("canceled");
	});
});
