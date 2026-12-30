import { Schedule } from "@alchemy/db/models/schedule.model";

import { createLogger, errorMessage } from "../lib/logger";
import { eventsMayFire, loadServerState } from "../services/schedule-awake";
import type { DeferredRun } from "../services/schedule-triggers";
import { missedBefore } from "./missed-runs";

/**
 * "After" runs that start later: they have a delay, or the run they follow
 * ended while the control plane stopped. They wait on their schedule
 * (`deferredRuns`), so a restart or a crash does not lose them, and the
 * first tick after their time starts them.
 */

const log = createLogger("scheduler");

/** Kept per schedule: far more than one delay (an hour at most) can hold. */
const MAX_DEFERRED = 20;
const MAX_RESUMED_PER_TICK = 50;

/** Store one run until its time has come. */
export async function deferRun(run: DeferredRun): Promise<void> {
	const { cause, depth, scheduleId, startAt } = run;
	await Schedule.updateOne(
		{ _id: scheduleId, enabled: true, "trigger.kind": "after" },
		{
			$push: {
				deferredRuns: {
					$each: [{ cause, depth, startAt }],
					$slice: -MAX_DEFERRED,
				},
			},
		}
	).exec();
}

/**
 * Start the stored runs whose time has come. One update takes them off the
 * schedule, so two instances never start the same run. Runs due together
 * count as one, and one that is too late (MISSED_RUN_GRACE_MS) or whose
 * server sleeps now does not start, like after a delay without a restart.
 */
export async function resumeDeferredRuns(
	now: Date,
	run: (input: {
		cause: string;
		depth: number;
		kind: "after";
		scheduleId: string;
	}) => Promise<boolean>
): Promise<number> {
	let started = 0;
	for (let i = 0; i < MAX_RESUMED_PER_TICK; i += 1) {
		// The document from before the update still has the runs.
		const taken = await Schedule.findOneAndUpdate(
			{ "deferredRuns.startAt": { $lte: now } },
			{ $pull: { deferredRuns: { startAt: { $lte: now } } } },
			{ returnDocument: "before" }
		).exec();
		if (!taken) {
			break;
		}
		const due = (taken.deferredRuns ?? []).find(
			({ startAt }) => startAt <= now && startAt >= missedBefore(now)
		);
		const scheduleId = taken._id.toString();
		if (!due) {
			log.info("deferred schedule run dropped: too late", { scheduleId });
			continue;
		}
		try {
			const awake = eventsMayFire(
				await loadServerState(taken.serverId.toString())
			);
			const { cause, depth } = due;
			if (awake && (await run({ cause, depth, kind: "after", scheduleId }))) {
				started += 1;
			}
		} catch (error) {
			log.warn("deferred schedule run failed to start", {
				error: errorMessage(error),
				scheduleId,
			});
		}
	}
	return started;
}
