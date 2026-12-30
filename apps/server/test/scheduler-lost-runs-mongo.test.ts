import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { Schedule } from "@alchemy/db/models/schedule.model";

import { LOST_RUN_LINE } from "../src/scheduler/lost-runs";
import { Scheduler } from "../src/scheduler/scheduler";
import { createGameServer } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { addSchedule, scheduleWorld } from "./helpers/schedule-world";

/**
 * Issue #246: the process that held a run died without storing its end. The
 * run must not say "running" until the next slot, or for good.
 */

const itMongo = registerMongoSuite({
	models: [ActivityLog, GameServer, Schedule],
});

/** A schedule whose last run began ten minutes ago and has no end. */
async function runningSchedule(fields: Record<string, unknown> = {}) {
	const server = await createGameServer("owner");
	const schedule = await addSchedule(server._id.toString(), "owner", {
		lastRun: {
			finishedAt: null,
			log: "[1/2] command: say one",
			startedAt: new Date(Date.now() - 600_000),
			status: "running",
			trigger: "schedule",
		},
		lockedBy: "dead",
		lockedUntil: new Date(Date.now() - 1000),
		nextRunAt: new Date(Date.now() + 3_600_000),
		...fields,
	});
	return schedule._id.toString();
}

describe("a run whose process died", () => {
	itMongo("is failed once, with a line that says why", async () => {
		const id = await runningSchedule();
		const { calls, deps } = scheduleWorld();
		const a = new Scheduler(deps, { instanceId: "a" });
		const b = new Scheduler(deps, { instanceId: "b" });
		const now = new Date();
		await Promise.all([a.tick(now), b.tick(now)]);
		const doc = await Schedule.findById(id).lean();
		expect(doc?.lastRun?.status).toBe("failed");
		expect(doc?.lastRun?.finishedAt).toEqual(now);
		expect(doc?.lastRun?.log).toBe(`[1/2] command: say one\n${LOST_RUN_LINE}`);
		expect(doc?.lockedBy).toBeNull();
		expect(doc?.lockedUntil).toBeNull();
		expect(doc?.enabled).toBe(true);
		expect(calls).toEqual([]);
		const activity = await ActivityLog.find({ type: "schedule.run" }).lean();
		expect(activity).toHaveLength(1);
		expect(activity[0]?.metadata).toMatchObject({
			reason: "lost",
			scheduleId: id,
			status: "failed",
		});
	});

	itMongo("a schedule that is due is recorded, then runs", async () => {
		const id = await runningSchedule({
			nextRunAt: new Date(Date.now() - 1000),
		});
		const { calls, deps } = scheduleWorld();
		const scheduler = new Scheduler(deps, { instanceId: "a" });
		expect(await scheduler.tick()).toBe(1);
		await scheduler.drain();
		expect(calls).toEqual(["say hi"]);
		const doc = await Schedule.findById(id).lean();
		expect(doc?.lastRun?.status).toBe("succeeded");
		const lost = await ActivityLog.countDocuments({
			"metadata.reason": "lost",
		});
		expect(lost).toBe(1);
	});

	itMongo("a run another instance still holds is left alone", async () => {
		const id = await runningSchedule({
			lockedBy: "alive",
			lockedUntil: new Date(Date.now() + 60_000),
		});
		const { deps } = scheduleWorld();
		await new Scheduler(deps, { instanceId: "a" }).tick();
		const doc = await Schedule.findById(id).lean();
		expect(doc?.lastRun?.status).toBe("running");
		expect(doc?.lockedBy).toBe("alive");
		expect(await ActivityLog.countDocuments({})).toBe(0);
	});
});
