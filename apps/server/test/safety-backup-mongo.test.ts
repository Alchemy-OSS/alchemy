import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import type { Backup } from "@alchemy/shared/protocol";

import { createSafetyBackup } from "../src/services/game-ops";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { AgentRpcFailure, FakeAgent } from "./helpers/fake-agent";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * The backup before a world, version or modpack change: its end is noticed
 * when the agent's last event is lost (#203).
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, BackupRecord, GameServer],
});

const TIMES = { pollMs: 10, timeoutMs: 1500 };

function safety(fields: Partial<Backup> = {}): Backup {
	return {
		createdAt: Date.now(),
		id: "bk_safety",
		name: "Before a change",
		sizeBytes: 4,
		status: "ready",
		...fields,
	};
}

/** A server whose agent says "creating" twice: as an event and as the answer. */
async function world(list: () => { backups: Backup[] }) {
	const { deps } = createTestApp();
	const owner = await createUser("owner");
	const serverId = (await createGameServer(owner.id))._id.toString();
	const creating = safety({ sizeBytes: 0, status: "creating" });
	const agent = new FakeAgent(deps.hub, serverId, {
		handlers: {
			"backup.create": () => {
				deps.bus.publish(serverId, { backup: creating, type: "backup" });
				return creating;
			},
			"backup.list": list,
		},
	});
	await agent.connect();
	const run = () =>
		createSafetyBackup(deps, serverId, "Before a change", owner.id, TIMES);
	return { run };
}

describe("the safety backup before a change", () => {
	itMongo("is ready when the agent's list says so", async () => {
		const { run } = await world(() => ({ backups: [safety()] }));
		expect((await run()).status).toBe("ready");
	});

	itMongo("fails with the reason of the agent's list", async () => {
		const { run } = await world(() => ({
			backups: [safety({ error: "interrupted", status: "failed" })],
		}));
		await expect(run()).rejects.toMatchObject({
			code: "backup_failed",
			message: "The safety backup failed: interrupted; nothing was changed",
		});
	});

	itMongo("goes on waiting while the agent cannot answer", async () => {
		let asked = 0;
		const { run } = await world(() => {
			asked += 1;
			if (asked === 1) {
				throw new AgentRpcFailure("internal", "restarting");
			}
			return { backups: [safety()] };
		});
		expect((await run()).status).toBe("ready");
		expect(asked).toBe(2);
	});

	itMongo("times out when nobody finishes it", async () => {
		const { run } = await world(() => ({
			backups: [safety({ status: "creating" })],
		}));
		await expect(run()).rejects.toMatchObject({
			code: "backup_failed",
			message: "The safety backup timed out",
		});
	});
});
