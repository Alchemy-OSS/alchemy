import { describe, expect, spyOn } from "bun:test";
import { AccountDeletion } from "@alchemy/db/models/account-deletion.model";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { log } from "evlog";
import { ADOPTED_SERVER_CODE } from "../src/lib/adopted";
import { purgeDueAccountDeletions } from "../src/services/account-deletion";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * #88: an account that owns an adopted server cannot be deleted until an
 * operator detaches it, and a scheduled deletion never retries (and
 * re-logs) the refused teardown on every sweep.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [GameServer, ProvisionJob, ActivityLog, AccountDeletion],
});

const ADOPTION = {
	at: new Date(),
	by: "ops@example.test",
	fileOwner: "1001:1001",
	unit: "tf2.service",
};

describe("account deletion with an adopted server", () => {
	itMongo("is refused until an operator detaches it", async () => {
		const { request } = createTestApp();
		const owner = await createUser("adopted-owner");
		const server = await createGameServer(owner.id, {
			adopted: ADOPTION,
			gameId: "tf2",
			status: "active",
		});
		const response = await request(owner, "POST", "/api/account/deletion", {
			confirmEmail: owner.email,
		});
		expect(response.status).toBe(409);
		const body = (await response.json()) as {
			code?: string;
			error?: { code?: string };
		};
		expect(body.code ?? body.error?.code).toBe(ADOPTED_SERVER_CODE);
		expect(await AccountDeletion.countDocuments({ userId: owner.id })).toBe(0);
		expect(await ProvisionJob.countDocuments({ serverId: server._id })).toBe(0);
		expect((await GameServer.findById(server._id).lean())?.status).toBe(
			"active"
		);
	});

	itMongo("a scheduled deletion waits without an error loop", async () => {
		const { deps } = createTestApp();
		const owner = await createUser("adopted-scheduled");
		const server = await createGameServer(owner.id, {
			adopted: ADOPTION,
			gameId: "tf2",
			status: "active",
		});
		await AccountDeletion.create({
			email: owner.email,
			purgeAt: new Date(Date.now() - 60_000),
			requestedAt: new Date(Date.now() - 31 * 24 * 60 * 60_000),
			userId: owner.id,
		});
		const errors = spyOn(log, "error");
		try {
			for (let sweep = 0; sweep < 3; sweep += 1) {
				expect(await purgeDueAccountDeletions(deps)).toBe(0);
			}
			const messages = errors.mock.calls.map(
				(call) => (call[0] as unknown as { message?: string }).message
			);
			expect(messages).toEqual([
				"account purge is overdue: server teardowns pending",
			]);
		} finally {
			errors.mockRestore();
		}
		expect(await ProvisionJob.countDocuments({ serverId: server._id })).toBe(0);
		expect((await GameServer.findById(server._id).lean())?.status).toBe(
			"active"
		);
		// The operator detaches it (a soft delete): the purge goes ahead.
		await GameServer.updateOne(
			{ _id: server._id },
			{ $set: { status: "deleted" } }
		);
		expect(await purgeDueAccountDeletions(deps)).toBe(1);
	});
});
