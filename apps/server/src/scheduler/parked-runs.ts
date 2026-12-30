import {
	Schedule,
	type ScheduleDoc,
	type ScheduleParkedRun,
} from "@alchemy/db/models/schedule.model";
import type { ScheduleStep } from "@alchemy/shared/schedules";

import type { ClaimedRun, RunLock, TriggeredRun } from "./due-runs";
import { MISSED_RUN_GRACE_MS, missedBefore } from "./missed-runs";
import type { ResumePoint } from "./step-pause";
import type { RunOutcome } from "./steps";

/**
 * A run stopped by a control plane restart, between two steps or during a
 * wait, is stored on its schedule (`parked`) with the lock released. It
 * still counts as running (see `unlocked`) until the next instance claims
 * it. A process that dies without a clean stop parks nothing: its lock
 * expires as before.
 */

/** Store where the run is and release the lock; null when the lock is lost. */
export async function parkRun(
	run: { id: ScheduleDoc["_id"]; instanceId: string; log: string },
	state: {
		point: ResumePoint;
		runAs: string;
		steps: ScheduleStep[];
		triggered: TriggeredRun | undefined;
	}
): Promise<ScheduleDoc | null> {
	const { point, runAs, steps, triggered } = state;
	const park = (armed: boolean) => {
		const parked: ScheduleParkedRun = {
			armed,
			cause: triggered?.cause ?? null,
			depth: triggered?.depth ?? 0,
			resumeAt: point.resumeAt,
			runAs,
			skippedBackups: point.skippedBackups,
			stepIndex: point.stepIndex,
			steps,
			waiting: point.waiting,
		};
		return Schedule.findOneAndUpdate(
			{ _id: run.id, enabled: armed, lockedBy: run.instanceId },
			{
				$set: {
					"lastRun.log": run.log,
					lockedBy: null,
					lockedUntil: null,
					parked,
				},
			},
			{ returnDocument: "after" }
		).exec();
	};
	return (await park(true)) ?? (await park(false));
}

/**
 * Atomically take over one parked run (or null): the claim empties `parked`,
 * so two instances never go on with the same run.
 */
export async function claimParked(lock: RunLock): Promise<ClaimedRun | null> {
	// The document from before the claim still has the parked run.
	const schedule = await Schedule.findOneAndUpdate(
		{ parked: { $ne: null } },
		{ $set: { ...lock, parked: null } },
		{ returnDocument: "before" }
	).exec();
	if (!schedule?.parked) {
		return null;
	}
	const { parked } = schedule;
	const { cause, depth, runAs } = parked;
	const manual = schedule.lastRun?.trigger === "manual";
	return {
		schedule,
		start: {
			manualUserId: manual ? runAs : undefined,
			parked,
			triggered: cause === null ? undefined : { cause, depth },
		},
	};
}

/** Why a claimed parked run must not go on, or null when it may. */
export function parkedRunEnd(
	enabled: boolean,
	parked: ScheduleParkedRun
): { line: string; status: RunOutcome["status"] } | null {
	if (parked.armed && !enabled) {
		return {
			line: "Stopped: this schedule was switched off while the platform restarted",
			status: "skipped",
		};
	}
	if (parked.resumeAt < missedBefore(new Date())) {
		return {
			line: `Stopped: the platform restarted and this run could not go on within ${MISSED_RUN_GRACE_MS / 60_000} minutes`,
			status: "failed",
		};
	}
	return null;
}
