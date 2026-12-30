import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { Schedule } from "@alchemy/db/models/schedule.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";

import { MISSED_RUN_GRACE_MS } from "../src/scheduler/missed-runs";
import { Scheduler } from "../src/scheduler/scheduler";
import {
	createGameServer,
	createTestApp,
	createUser,
	type TestUser,
} from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	addMember,
	addSchedule,
	scheduleWorld,
} from "./helpers/schedule-world";
import { waitFor } from "./helpers/wait";

/**
 * A control plane restart in the middle of a run: the run is parked on its
 * schedule, still counts as running, and the next instance goes on with it
 * once, unless it is too late or the schedule was switched off or deleted.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, Schedule, ServerMember],
});

const STEPS = [
	{ command: "say one", type: "command" },
	{ seconds: 60, type: "wait" },
	{ command: "say two", type: "command" },
];

/**
 * A run stopped after its first step. `overdueMs` is how long ago its wait
 * ended.
 */
async function parkedWorld(
	overdueMs: number,
	options: { asMember?: boolean; manual?: boolean } = {}
) {
	const owner = await createUser("owner");
	const member = await createUser("member");
	const server = await createGameServer(owner.id);
	const serverId = server._id.toString();
	await addMember(serverId, owner.id, member.id, [
		"schedules",
		"console.write",
	]);
	const creator: TestUser = options.asMember ? member : owner;
	const schedule = await addSchedule(serverId, creator.id, {
		steps: STEPS,
		...(options.manual ? { enabled: false, nextRunAt: null } : {}),
	});
	const id = schedule._id.toString();
	const { calls, deps } = scheduleWorld();
	const first = new Scheduler(deps, { instanceId: "first" });
	if (options.manual) {
		await first.runNow(id, owner.id);
	} else {
		expect(await first.tick()).toBe(1);
	}
	await waitFor(() => calls.length > 0, { message: "the first step" });
	await first.stop();
	const parked = await Schedule.findById(id).lean();
	expect(parked?.parked).toMatchObject({ runAs: creator.id, stepIndex: 1 });
	expect(parked?.lastRun?.status).toBe("running");
	expect(parked?.lockedBy).toBeNull();
	// The stop may come just before or inside the wait: pin it.
	await Schedule.updateOne(
		{ _id: id },
		{
			$set: {
				"parked.resumeAt": new Date(Date.now() - overdueMs),
				"parked.waiting": true,
			},
		}
	);
	const resume = async () => {
		const next = new Scheduler(deps, { instanceId: "next" });
		const started = await next.tick();
		await next.drain();
		return { doc: await Schedule.findById(id).lean(), started };
	};
	return { calls, deps, id, member, owner, resume, serverId };
}

describe("a run stopped by a restart", () => {
	itMongo("still counts as running, then goes on exactly once", async () => {
		const { calls, deps, id, owner } = await parkedWorld(1000);
		const b = new Scheduler(deps, { instanceId: "b" });
		const c = new Scheduler(deps, { instanceId: "c" });
		await expect(b.runNow(id, owner.id)).rejects.toMatchObject({
			code: "busy",
			status: 409,
		});
		const started = await Promise.all([b.tick(), c.tick()]);
		expect(started[0] + started[1]).toBe(1);
		await Promise.all([b.drain(), c.drain()]);
		expect(calls).toEqual(["say one", "say two"]);
		const doc = await Schedule.findById(id).lean();
		expect(doc?.parked).toBeNull();
		expect(doc?.lockedBy).toBeNull();
		expect(doc?.lastRun?.status).toBe("succeeded");
		expect(doc?.lastRun?.log).toBe(
			[
				"[1/3] command: say one",
				"Continued after a platform restart",
				"[2/3] wait: 60s",
				"[3/3] command: say two",
			].join("\n")
		);
	});

	itMongo("a manual run of a disabled schedule goes on too", async () => {
		const { calls, resume } = await parkedWorld(1000, { manual: true });
		const { doc } = await resume();
		expect(calls).toEqual(["say one", "say two"]);
		expect(doc?.lastRun?.status).toBe("succeeded");
		expect(doc?.lastRun?.trigger).toBe("manual");
		expect(doc?.enabled).toBe(false);
	});

	itMongo("fails when it is more than 15 minutes too late", async () => {
		const { calls, resume } = await parkedWorld(MISSED_RUN_GRACE_MS + 1000);
		const { doc } = await resume();
		expect(calls).toEqual(["say one"]);
		expect(doc?.lastRun?.status).toBe("failed");
		expect(doc?.lastRun?.log).toEndWith(
			"this run could not go on within 15 minutes"
		);
		expect(doc?.parked).toBeNull();
		expect(doc?.enabled).toBe(true);
	});

	itMongo("does not go on when switched off meanwhile", async () => {
		const { calls, id, resume } = await parkedWorld(1000);
		await Schedule.updateOne({ _id: id }, { $set: { enabled: false } });
		const { doc } = await resume();
		expect(calls).toEqual(["say one"]);
		expect(doc?.lastRun?.status).toBe("skipped");
		expect(doc?.lastRun?.log).toContain("was switched off");
	});

	itMongo("does not go on when deleted meanwhile", async () => {
		const { calls, id, owner, resume, serverId } = await parkedWorld(1000);
		const t = createTestApp();
		const deleted = await t.request(
			owner,
			"DELETE",
			`/api/servers/${serverId}/schedules/${id}`
		);
		expect(deleted.status).toBe(200);
		const { started } = await resume();
		expect(started).toBe(0);
		expect(calls).toEqual(["say one"]);
	});

	itMongo("does not go on when its creator lost the permissions", async () => {
		const { calls, member, resume } = await parkedWorld(1000, {
			asMember: true,
		});
		await ServerMember.deleteMany({ userId: member.id });
		const { doc } = await resume();
		expect(calls).toEqual(["say one"]);
		expect(doc?.enabled).toBe(false);
		expect(doc?.lastRun?.status).toBe("skipped");
		expect(doc?.lastRun?.reason).toBe("creator_lost_permission");
	});

	itMongo("the parked state stays out of the API", async () => {
		const { owner, serverId } = await parkedWorld(1000);
		const list = await createTestApp().request(
			owner,
			"GET",
			`/api/servers/${serverId}/schedules`
		);
		expect(list.status).toBe(200);
		expect(await list.text()).not.toContain("parked");
	});
});
