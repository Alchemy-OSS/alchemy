import {
	BACKUP_CHANGES_RPC_TIMEOUT_MS,
	BACKUP_NOTHING_CHANGED,
	describeBackupChange,
} from "@alchemy/shared/backup-changes";
import type { ScheduleStep } from "@alchemy/shared/schedules";

import type { TunnelHub } from "../tunnel/hub";

/**
 * Parity gap 5: the "only if something changed" check of a scheduled backup
 * step. The agent decides (see `@alchemy/shared/backup-changes`); every
 * doubt here (an old agent, a failed or timed out call, a manual run without
 * a schedule id) means the backup runs as usual.
 */
export type BackupChangeCheck =
	| { line: string; skip: true }
	| { note: string | null; skip: false };

/** Run log text of a step skipped because nothing changed. */
export function skippedLine(reason: string): string {
	return `${BACKUP_NOTHING_CHANGED} (${describeBackupChange(reason)})`;
}

/** Whether a step's log message is a skip from {@link checkBackupChanges}. */
export function isSkippedBackup(message: string): boolean {
	return message.startsWith(BACKUP_NOTHING_CHANGED);
}

/** 1 when `step` was a backup skipped because nothing changed, else 0. */
export function skippedBackupCount(
	step: ScheduleStep,
	message: string
): number {
	return step.type === "backup" && isSkippedBackup(message) ? 1 : 0;
}

/** Status of a run without failures: "skipped" when every step was a skipped backup. */
export function finishedRunStatus(
	total: number,
	skippedBackups: number
): "skipped" | "succeeded" {
	return total > 0 && skippedBackups === total ? "skipped" : "succeeded";
}

export async function checkBackupChanges(
	hub: Pick<TunnelHub, "call" | "hasFeature">,
	schedule: { id?: string; serverId: string },
	step: Extract<ScheduleStep, { type: "backup" }>
): Promise<BackupChangeCheck> {
	if (!step.onlyIfChanged) {
		return { note: null, skip: false };
	}
	const { serverId } = schedule;
	if (
		schedule.id === undefined ||
		!hub.hasFeature(serverId, "backup-changes")
	) {
		return {
			note: "this server's agent cannot check for changes, backed up as usual",
			skip: false,
		};
	}
	try {
		const answer = await hub.call(
			serverId,
			"backup.changes",
			{ scheduleId: schedule.id },
			{ timeoutMs: BACKUP_CHANGES_RPC_TIMEOUT_MS }
		);
		if (answer.changed === false) {
			return { line: skippedLine(answer.reason), skip: true };
		}
		return {
			note: `checked for changes: ${describeBackupChange(answer.reason)}`,
			skip: false,
		};
	} catch {
		return {
			note: "could not check for changes, backed up to be safe",
			skip: false,
		};
	}
}
