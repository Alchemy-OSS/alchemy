import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { Schedule } from "@alchemy/db/models/schedule.model";

import { MISSED_RUN_GRACE_MS } from "../src/scheduler/missed-runs";
import { Scheduler } from "../src/scheduler/scheduler";
import { createGameServer } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { addSchedule, scheduleWorld } from "./helpers/schedule-world";
import { waitFor } from "./helpers/wait";

/**
 * Issues #248 and #285: the control plane restarts or crashes while an
 * "after" schedule waits for its delay. The next instance starts it, once
 * and at its time.
 */

const itMongo = registerMongoSuite({
	models: [ActivityLog, GameServer, Schedule],
});

/** A finished run whose "after" schedule waits; `end` is how it stops. */
async function stoppedWorld(end: "crash" | "stop" = "stop") {
	const server = await createGameServer("owner");
	const serverId = server._id.toString();
	await GameServer.updateOne(
		{ _id: serverId },
		{ $set: { desiredState: "running", status: "active" } }
	);
	const parent = await addSchedule(serverId, "owner", { name: "Backup" });
	const parentId = parent._id.toString();
	const child = await addSchedule(serverId, "owner", {
		name: "Tell",
		nextRunAt: null,
		steps: [{ command: "say done", type: "command" }],
		trigger: {
			delaySeconds: 600,
			kind: "after",
			on: "any",
			scheduleId: parentId,
		},
	});
	const childId = child._id.toString();
	const { calls, deps } = scheduleWorld();
	const first = new Scheduler(deps, { instanceId: "first", tickMs: 3_600_000 });
	first.start();
	try {
		await waitFor(
			async () =>
				(await Schedule.findById(parentId).lean())?.lastRun?.status ===
				"succeeded",
			{ message: "the first schedule to end" }
		);
		if (end === "crash") {
			await waitFor(
				async () =>
					(await Schedule.findById(childId).lean())?.deferredRuns?.length === 1,
				{ message: "the delayed run in the database, without a stop" }
			);
		}
	} finally {
		await first.stop();
	}
	// Its own next run must not come due while a test moves the clock.
	await Schedule.updateOne(
		{ _id: parentId },
		{ $set: { enabled: false, nextRunAt: null } }
	);
	const stored = await Schedule.findById(childId).lean();
	return {
		calls,
		childId,
		deps,
		serverId,
		startAt: stored?.deferredRuns?.[0]?.startAt.getTime() ?? 0,
		stored,
	};
}

describe("a delayed after run over a restart", () => {
	itMongo("starts at its time, exactly once", async () => {
		const { calls, childId, deps, startAt, stored } = await stoppedWorld();
		expect(stored?.deferredRuns).toHaveLength(1);
		expect(startAt).toBeGreaterThan(Date.now());
		expect(calls).toEqual(["say hi"]);
		const a = new Scheduler(deps, { instanceId: "a" });
		const b = new Scheduler(deps, { instanceId: "b" });
		expect(await a.tick(new Date(startAt - 1000))).toBe(0);
		const due = new Date(startAt);
		const started = await Promise.all([a.tick(due), b.tick(due)]);
		expect(started[0] + started[1]).toBe(1);
		await Promise.all([a.drain(), b.drain()]);
		expect(calls).toEqual(["say hi", "say done"]);
		const doc = await Schedule.findById(childId).lean();
		expect(doc?.deferredRuns).toEqual([]);
		expect(doc?.lastRun?.status).toBe("succeeded");
		expect(doc?.lastRun?.log).toContain("Backup");
	});

	itMongo("is kept without a stop, so a crash does not lose it", async () => {
		const { calls, deps, startAt, stored } = await stoppedWorld("crash");
		// The stop at the end of the test does not store it a second time.
		expect(stored?.deferredRuns).toHaveLength(1);
		const next = new Scheduler(deps, { instanceId: "next" });
		expect(await next.tick(new Date(startAt))).toBe(1);
		await next.drain();
		expect(calls).toEqual(["say hi", "say done"]);
	});

	itMongo("is dropped when it is too late", async () => {
		const { calls, childId, deps, startAt } = await stoppedWorld();
		const next = new Scheduler(deps, { instanceId: "next" });
		const late = new Date(startAt + MISSED_RUN_GRACE_MS + 1000);
		expect(await next.tick(late)).toBe(0);
		await next.drain();
		expect(calls).toEqual(["say hi"]);
		const doc = await Schedule.findById(childId).lean();
		expect(doc?.deferredRuns).toEqual([]);
		expect(doc?.lastRun).toBeNull();
	});

	itMongo("does not start on a sleeping server or when paused", async () => {
		for (const pause of [false, true]) {
			const { calls, childId, deps, serverId, startAt } = await stoppedWorld();
			if (pause) {
				await Schedule.updateOne(
					{ _id: childId },
					{ $set: { enabled: false } }
				);
			} else {
				await GameServer.updateOne(
					{ _id: serverId },
					{ $set: { status: "hibernated" } }
				);
			}
			const next = new Scheduler(deps, { instanceId: "next" });
			expect(await next.tick(new Date(startAt))).toBe(0);
			await next.drain();
			expect(calls).toEqual(["say hi"]);
			expect((await Schedule.findById(childId).lean())?.lastRun).toBeNull();
		}
	});
});
