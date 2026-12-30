import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { Schedule } from "@alchemy/db/models/schedule.model";

import { createAgentHooks } from "../src/tunnel/agent-hooks";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { addSchedule } from "./helpers/schedule-world";

/** Issue #283: an idle server does not go to sleep in the middle of a run. */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ProvisionJob, Schedule],
});

describe("an idle server with a schedule", () => {
	itMongo("stays awake until the run has ended", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, {
			autoHibernate: { enabled: true, idleMinutes: 5 },
		});
		const serverId = server._id.toString();
		const schedule = await addSchedule(serverId, owner.id, {
			lockedBy: "a",
			lockedUntil: new Date(Date.now() + 60_000),
		});
		const hooks = createAgentHooks({
			bus: t.deps.bus,
			getHub: () => t.deps.hub,
			queue: t.deps.queue,
			store: t.deps.store,
		});
		const idle = { event: "idle", idleSeconds: 60 * 60 } as const;
		const jobs = () => ProvisionJob.countDocuments({ serverId }).exec();

		await hooks.onEvent(serverId, idle);
		expect((await GameServer.findById(serverId))?.desiredState).toBe("running");
		expect(await jobs()).toBe(0);

		await Schedule.updateOne(
			{ _id: schedule._id },
			{ $set: { lockedBy: null, lockedUntil: null } }
		).exec();
		await hooks.onEvent(serverId, idle);
		expect((await GameServer.findById(serverId))?.desiredState).toBe(
			"hibernated"
		);
		expect(await jobs()).toBe(1);
	});
});
