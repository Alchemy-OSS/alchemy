import { renderBackupName, type ScheduleStep } from "@alchemy/shared/schedules";

import { rpcTimeoutFor } from "../tunnel/rpc";
import { checkBackupChanges } from "./backup-changes";
import { rotateBackups, waitForBackup } from "./backup-wait";
import { copyBackupOffsite } from "./offsite-copy";
import { loadServer } from "./server-steps";
import { describeError, StepFailure, StepSkipped } from "./step-errors";
import type { RunnableSchedule, StepContext } from "./steps";

/** v8: server statuses in which the game data can not change (asleep or suspended). */
const ASLEEP_STATUSES: ReadonlySet<string> = new Set([
	"hibernated",
	"hibernating",
	"suspended",
]);

/** v8: log line of a backup step skipped on a sleeping server. */
export const SERVER_ASLEEP_MESSAGE =
	"The server is asleep: nothing changed since it went to sleep";

/** A `backup` step: create, wait, then rotate with `keepLast` (v3 H9). */
export async function runBackupStep(
	ctx: StepContext,
	schedule: RunnableSchedule,
	step: Extract<ScheduleStep, { type: "backup" }>
): Promise<string> {
	const { deps } = ctx;
	const { serverId } = schedule;
	if (!deps.hub.isConnected(serverId)) {
		// v8: a sleeping server has nothing new to back up (its data did not
		// change since the sleep). Awake but unreachable still fails.
		const asleep = await loadServer(deps, serverId);
		if (ASLEEP_STATUSES.has(asleep.status)) {
			throw new StepSkipped(SERVER_ASLEEP_MESSAGE);
		}
		throw new StepFailure("Server is not running");
	}
	// Parity gap 5: "only if something changed" (no backup, no rotation).
	const changes = await checkBackupChanges(deps.hub, schedule, step);
	if (changes.skip) {
		return changes.line;
	}
	const server = await loadServer(deps, serverId);
	const name = renderBackupName(step.nameTemplate, {
		date: new Date(),
		scheduleName: schedule.name,
		serverName: server.name,
		timezone: schedule.timezone,
	});
	// v3 H9: agents with "disk-events" tag backups with the schedule.
	const tagged =
		schedule.id !== undefined && deps.hub.hasFeature(serverId, "disk-events");
	const rotateId =
		step.keepLast !== undefined && tagged ? schedule.id : undefined;
	let removed = 0;
	if (rotateId !== undefined && step.keepLast !== undefined) {
		// Make room first: the agent refuses a create once it holds
		// AGENT_MAX_BACKUPS, which would otherwise wedge the schedule for good.
		removed += await rotateBackups(
			deps,
			serverId,
			rotateId,
			step.keepLast - 1,
			{ onlyWhenFull: true }
		);
	}
	const backup = await waitForBackup(ctx, serverId, () =>
		deps.hub.call(
			serverId,
			"backup.create",
			tagged ? { name, scheduleId: schedule.id } : { name },
			{ timeoutMs: rpcTimeoutFor("backup.create") }
		)
	);
	if (backup.status !== "ready") {
		throw new StepFailure(
			`Backup "${name}" failed${backup.error ? `: ${backup.error}` : ""}`
		);
	}
	let summary = `${name} (${Math.round(backup.sizeBytes / 1024 / 1024)} MiB)`;
	if (changes.note) {
		summary += `; ${changes.note}`;
	}
	summary += await copyBackupOffsite(deps, schedule, backup.id, step);
	if (rotateId === undefined || step.keepLast === undefined) {
		return summary;
	}
	try {
		removed += await rotateBackups(deps, serverId, rotateId, step.keepLast);
	} catch (error) {
		// The new backup is there: old ones that stay do not fail the run.
		summary += `; older backups could not be removed: ${describeError(error)}`;
	}
	return removed > 0
		? `${summary}; removed ${removed} older backup${removed === 1 ? "" : "s"} of this schedule`
		: summary;
}
