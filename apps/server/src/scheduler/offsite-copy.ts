import type { ScheduleStep } from "@alchemy/shared/schedules";

import { toApiHttpError } from "../lib/errors";
import { StepFailure } from "./step-errors";
import type { RunnableSchedule, StepDeps } from "./steps";

/**
 * The offsite copy of a scheduled backup: the one a backup step asks for
 * (`offsite`, v4 F2) or, without it, the automatic copy of the backup space
 * add-on.
 */
export function copyBackupOffsite(
	deps: StepDeps,
	schedule: RunnableSchedule,
	backupId: string,
	step: Extract<ScheduleStep, { type: "backup" }>
): Promise<string> {
	return step.offsite
		? copyOffsite(deps, schedule, backupId, step.keepLast)
		: copyOffsiteAutomatically(deps, schedule, backupId);
}

/** v4 F2: copy a scheduled backup offsite (rotating the schedule's copies). */
async function copyOffsite(
	deps: StepDeps,
	schedule: RunnableSchedule,
	backupId: string,
	keepLast: number | undefined
): Promise<string> {
	if (!deps.offsite?.enabled) {
		throw new StepFailure(
			"Offsite backups are not configured on this platform"
		);
	}
	try {
		await deps.offsite.upload(schedule.serverId, backupId, {
			reason: "schedule",
			...(schedule.id ? { scheduleId: schedule.id } : {}),
		});
	} catch (error) {
		throw new StepFailure(
			`Offsite copy failed: ${toApiHttpError(error).message}`
		);
	}
	if (schedule.id && keepLast !== undefined) {
		try {
			const removed = await deps.offsite.rotateSchedule(
				schedule.serverId,
				schedule.id,
				keepLast
			);
			return removed > 0
				? `; copied offsite (removed ${removed} older offsite cop${removed === 1 ? "y" : "ies"})`
				: "; copied offsite";
		} catch (error) {
			// The new copy is there: old ones that stay do not fail the run.
			return `; copied offsite (older offsite copies could not be removed: ${toApiHttpError(error).message})`;
		}
	}
	return "; copied offsite";
}

/**
 * Add-on backup storage: a scheduled backup is copied offsite by itself
 * when the server's allowance says so. A refused or failed copy does not
 * fail the run: the local backup is fine and the refusal was already
 * recorded (activity and notification).
 */
async function copyOffsiteAutomatically(
	deps: StepDeps,
	schedule: RunnableSchedule,
	backupId: string
): Promise<string> {
	const { offsite } = deps;
	if (!(offsite?.enabled && (await offsite.autoOffsite?.(schedule.serverId)))) {
		return "";
	}
	try {
		await offsite.upload(schedule.serverId, backupId, {
			reason: "schedule",
			...(schedule.id ? { scheduleId: schedule.id } : {}),
		});
	} catch (error) {
		return `; not copied offsite: ${toApiHttpError(error).message}`;
	}
	return "; copied offsite";
}
