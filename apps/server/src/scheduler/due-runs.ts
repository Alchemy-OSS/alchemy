import {
	Schedule,
	type ScheduleDoc,
	type ScheduleParkedRun,
} from "@alchemy/db/models/schedule.model";
import { triggerKindOf } from "@alchemy/shared/schedule-triggers";

import { ENGINE_KINDS, nextSlot, unlocked } from "./claims";
import { missedBefore } from "./missed-runs";

/** A run started by a batch 2 trigger (event, "after" or once). */
export interface TriggeredRun {
	/** Plain words for what started it ("When the server starts"). */
	cause: string;
	/** "after" links that led to this run (0 when none). */
	depth: number;
}

/** How a claimed run starts; empty for a plain clock run. */
export interface RunStart {
	/** Who pressed "Run now": the run uses their permissions. */
	manualUserId?: string;
	/** Set when the run goes on after a restart. */
	parked?: ScheduleParkedRun;
	triggered?: TriggeredRun;
}

/** The lock a claim writes: who runs it, and until when. */
export interface RunLock {
	lockedBy: string;
	lockedUntil: Date;
}

export interface ClaimedRun {
	schedule: ScheduleDoc;
	start: RunStart;
}

const ONCE_CAUSE = "Once at the set time; this schedule is now switched off";

/** Atomically claim the oldest due schedule still in its grace (or null). */
export async function claimDue(
	lock: RunLock,
	now: Date
): Promise<ClaimedRun | null> {
	const candidate = await Schedule.findOne({
		enabled: true,
		nextRunAt: { $gte: missedBefore(now), $lte: now },
		...unlocked(now),
		// Event and "after" schedules never run from the clock (batch 2).
		"trigger.kind": { $nin: [...ENGINE_KINDS] },
	})
		.sort({ nextRunAt: 1 })
		.select({ cron: 1, nextRunAt: 1, timezone: 1, trigger: 1 })
		.lean()
		.exec();
	if (!candidate) {
		return null;
	}
	// Null for a "once" schedule: the claim below switches it off.
	const next = nextSlot(candidate, now);
	const schedule = await Schedule.findOneAndUpdate(
		{
			_id: candidate._id,
			enabled: true,
			nextRunAt: candidate.nextRunAt,
			...unlocked(now),
			"trigger.kind": { $nin: [...ENGINE_KINDS] },
		},
		{
			$set: {
				...lock,
				lastRun: {
					finishedAt: null,
					log: "",
					startedAt: now,
					status: "running",
					trigger: "schedule",
				},
				nextRunAt: next,
				...(next ? {} : { enabled: false }),
			},
		},
		{ returnDocument: "after" }
	).exec();
	if (!schedule) {
		return null;
	}
	const once = triggerKindOf(schedule.trigger) === "once";
	return {
		schedule,
		start: once ? { triggered: { cause: ONCE_CAUSE, depth: 0 } } : {},
	};
}
