import { Schedule } from "@alchemy/db/models/schedule.model";

import { createLogger } from "../lib/logger";
import type { ServerBus } from "../realtime/bus";
import { logActivity } from "../services/activity";
import { publishSchedules } from "../services/schedule-access";
import { appendLog } from "./steps";

const log = createLogger("scheduler");

/** Lost runs ended per tick; the rest wait for the next one. */
const MAX_LOST_PER_TICK = 200;

/** Last line in the log of a run the platform lost. */
export const LOST_RUN_LINE =
	"Stopped: the platform restarted or had a problem during this run, so it did not finish";

/**
 * End every run that nobody runs any more: it still says "running", but its
 * lock has expired, so the process that held it died or could not store the
 * end. (A run that waits for the next instance has no lock, see
 * parked-runs.ts.) Without this the schedule would stay "running" until its
 * next slot, and a "once", event or "after" schedule for good. The update
 * checks the lock it read, so two instances never record the same run twice
 * and a run claimed meanwhile is left alone. `active` are the runs of this
 * instance: a late heartbeat is not a lost run. Starts no "after" schedule.
 */
export async function endLostRuns(
	bus: Pick<ServerBus, "publish">,
	now: Date,
	active: readonly string[]
): Promise<number> {
	const lost = await Schedule.find({
		_id: { $nin: [...active] },
		"lastRun.status": "running",
		lockedUntil: { $lt: now },
		parked: null,
	})
		.limit(MAX_LOST_PER_TICK)
		.select({ lastRun: 1, lockedBy: 1, lockedUntil: 1 })
		.lean()
		.exec();
	let ended = 0;
	for (const { _id, lastRun, lockedBy, lockedUntil } of lost) {
		const doc = await Schedule.findOneAndUpdate(
			{ _id, "lastRun.status": "running", lockedBy, lockedUntil, parked: null },
			{
				$set: {
					"lastRun.finishedAt": now,
					"lastRun.log": appendLog(lastRun?.log ?? "", LOST_RUN_LINE),
					"lastRun.status": "failed",
					lockedBy: null,
					lockedUntil: null,
				},
			},
			{ returnDocument: "after" }
		).exec();
		if (!doc) {
			continue;
		}
		ended += 1;
		const scheduleId = doc._id.toString();
		log.warn("lost schedule run ended", { lockedBy, scheduleId });
		await publishSchedules(bus, [doc]);
		await logActivity({
			message: `Schedule "${doc.name}" failed (the platform restarted during the run)`,
			metadata: {
				createdBy: doc.userId,
				reason: "lost",
				scheduleId,
				status: "failed",
				trigger: doc.lastRun?.trigger ?? "schedule",
			},
			serverId: doc.serverId.toString(),
			type: "schedule.run",
			userId: null,
		});
	}
	return ended;
}
