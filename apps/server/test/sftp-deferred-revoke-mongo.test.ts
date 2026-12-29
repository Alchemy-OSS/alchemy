import { describe, expect, spyOn } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { SFTP_REVOKE_ALL } from "../src/services/sftp";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { AgentRpcFailure, FakeAgent } from "./helpers/fake-agent";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { waitFor } from "./helpers/wait";

/**
 * #88: an SFTP revoke the API cannot send (its agent is away, or this is a
 * release standby, which has no hub) is stored and sent once the agent is
 * ready, never dropped: open sessions outlive a tunnel drop.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [GameServer, ProvisionJob, ActivityLog],
});

const pendingOf = async (serverId: unknown) =>
	(await GameServer.findById(serverId).lean())?.sftpRevokePending ?? [];

const revokes = (agent: FakeAgent) =>
	agent.calls.filter((call) => call.method === "sftp.revoke");

describe("deferred SFTP revokes", () => {
	itMongo("are stored while the agent is away, sent when ready", async () => {
		const { deps } = createTestApp();
		const owner = await createUser("sftp-away");
		const server = await createGameServer(owner.id, { sftpEnabled: true });
		const serverId = server._id.toString();
		expect(await deps.sftp.revoke(serverId, ["member-1"])).toBe(0);
		expect(await deps.sftp.revoke(serverId, ["member-1"])).toBe(0);
		expect(await pendingOf(server._id)).toEqual(["member-1"]);
		const agent = new FakeAgent(deps.hub, serverId, {
			features: ["sftp", "agent-requests"],
			handlers: { "sftp.revoke": () => ({ closed: 1 }) },
		});
		await agent.connect();
		await waitFor(() => revokes(agent).length > 0, { message: "revoke" });
		expect(revokes(agent)).toEqual([
			{ method: "sftp.revoke", params: { userIds: ["member-1"] } },
		]);
		await waitFor(async () => (await pendingOf(server._id)).length === 0);
	});

	itMongo("a revoke of every session wins over single users", async () => {
		const { deps } = createTestApp();
		const owner = await createUser("sftp-all");
		const server = await createGameServer(owner.id, { sftpEnabled: true });
		const serverId = server._id.toString();
		await deps.sftp.revoke(serverId, ["member-1"]);
		await deps.sftp.revoke(serverId);
		expect(await pendingOf(server._id)).toEqual(["member-1", SFTP_REVOKE_ALL]);
		const agent = new FakeAgent(deps.hub, serverId, {
			features: ["sftp", "agent-requests"],
			handlers: { "sftp.revoke": () => ({ closed: 2 }) },
		});
		await agent.connect();
		await waitFor(() => revokes(agent).length > 0, { message: "revoke" });
		expect(revokes(agent)).toEqual([{ method: "sftp.revoke", params: {} }]);
	});

	itMongo("the sweep keeps what the database did not take (#89)", async () => {
		const { deps } = createTestApp();
		const owner = await createUser("sftp-unstored");
		const server = await createGameServer(owner.id, { sftpEnabled: true });
		const serverId = server._id.toString();
		const updateOne = spyOn(GameServer, "updateOne").mockImplementation(() => {
			throw new Error("database is away");
		});
		try {
			expect(await deps.sftp.revoke(serverId, ["member-1"])).toBe(0);
			expect(await deps.sftp.revoke(serverId, ["member-2"])).toBe(0);
			// Still away on the next sweep: nothing is lost.
			expect(await deps.sftp.flushDeferredRevokes()).toBe(0);
		} finally {
			updateOne.mockRestore();
		}
		expect(await pendingOf(server._id)).toEqual([]);
		await deps.sftp.flushDeferredRevokes();
		expect((await pendingOf(server._id)).sort()).toEqual([
			"member-1",
			"member-2",
		]);
	});

	itMongo("the sweep sends what a standby stored; failures stay", async () => {
		const { deps } = createTestApp();
		const owner = await createUser("sftp-sweep");
		const online = await createGameServer(owner.id, { sftpEnabled: true });
		const away = await createGameServer(owner.id, { sftpEnabled: true });
		let fail = true;
		const agent = new FakeAgent(deps.hub, online._id.toString(), {
			features: ["sftp", "agent-requests"],
			handlers: {
				"sftp.revoke": () => {
					if (fail) {
						throw new AgentRpcFailure("internal", "agent busy");
					}
					return { closed: 1 };
				},
			},
		});
		await agent.connect();
		// Written by a standby while the agent was already back on this API.
		await GameServer.updateMany(
			{ _id: { $in: [online._id, away._id] } },
			{ $set: { sftpRevokePending: ["member-2"] } }
		);
		expect(await deps.sftp.flushDeferredRevokes()).toBe(1);
		expect(revokes(agent)).toHaveLength(1);
		expect(await pendingOf(online._id)).toEqual(["member-2"]);
		fail = false;
		expect(await deps.sftp.flushDeferredRevokes()).toBe(1);
		expect(revokes(agent)).toHaveLength(2);
		expect(await pendingOf(online._id)).toEqual([]);
		// Not connected: left for its agent's next welcome.
		expect(await pendingOf(away._id)).toEqual(["member-2"]);
	});
});
