import {
	BACKUP_FREE_SPACE_FACTOR,
	BACKUP_MIN_FREE_RATIO,
	DISK_FULL_PERCENT,
} from "@alchemy/shared/disk";
import { MIN_BILLED_RUNNING_MINUTES_PER_VM } from "@alchemy/shared/plans";
import type { Backup } from "@alchemy/shared/protocol";
import {
	AUTO_SLEEP_BACKUP_KEEP_LAST,
	AUTO_SLEEP_BACKUP_SCHEDULE_ID,
	MAX_BACKUP_KEEP_LAST,
} from "@alchemy/shared/schedules";

/**
 * The rules of the backup before sleep (./sleep-backup.ts): how long it may
 * take, which old backups make room for it, and when the disk is too full.
 */

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
/** One billed VM hour (running time is billed in whole started hours). */
export const BILLED_HOUR_MS = MIN_BILLED_RUNNING_MINUTES_PER_VM * MINUTE_MS;
/**
 * Time kept free after the backup for the rest of the sleep: the graceful
 * game stop (the worker allows 90 s for it) plus 60 s for sync, unmount and
 * the VM deletion.
 */
export const SLEEP_BACKUP_SHUTDOWN_RESERVE_MS = 150 * SECOND_MS;
/** A budget below this is not worth starting a backup for. */
export const SLEEP_BACKUP_MIN_BUDGET_MS = 30 * SECOND_MS;
/** Longest wait for the backup, even early in a billed hour. */
export const SLEEP_BACKUP_MAX_BUDGET_MS = 10 * MINUTE_MS;
/** The earliest an idle sleep starts before the hour ends (the longest backup). */
export const SLEEP_BACKUP_MAX_LEAD_MS =
	SLEEP_BACKUP_MAX_BUDGET_MS + SLEEP_BACKUP_SHUTDOWN_RESERVE_MS;
/**
 * Backup speed the idle sleep plans with: 16 MiB/s. Measured on Azure (#124):
 * 10,915 MiB in about 8 minutes, 23 MiB/s; the rest is margin for a slower
 * machine and a world that grew since its last backup.
 */
const PLANNED_BYTES_PER_MS = (16 * 1024 * 1024) / SECOND_MS;
/** Agents report `idle` once a minute, so the sleep starts up to this late. */
const IDLE_REPORT_INTERVAL_MS = MINUTE_MS;
/**
 * Backups an agent holds before it refuses `backup.create` (MAX_BACKUPS in
 * apps/agent/src/backups.ts; equal to MAX_BACKUP_KEEP_LAST). Failed entries
 * do not count.
 */
const AGENT_MAX_BACKUPS = MAX_BACKUP_KEEP_LAST;
/** Slots an automatic backup always leaves free for the owner. */
const OWNER_FREE_SLOTS = 1;

/**
 * How long before the end of the billed hour an idle server must start its
 * sleep so that a backup of `expectedBytes` fits: the planned backup time,
 * at most {@link SLEEP_BACKUP_MAX_BUDGET_MS}, plus the shutdown. Below about
 * 1.4 GiB this is less than the 5 minutes every server sleeps before the
 * hour ends.
 */
export function sleepBackupLeadMs(expectedBytes: number): number {
	const planned =
		IDLE_REPORT_INTERVAL_MS + Math.max(0, expectedBytes) / PLANNED_BYTES_PER_MS;
	return (
		Math.min(SLEEP_BACKUP_MAX_BUDGET_MS, planned) +
		SLEEP_BACKUP_SHUTDOWN_RESERVE_MS
	);
}

/**
 * Milliseconds the backup before sleep may take so the VM is gone before
 * its current billed hour ends, keeping {@link SLEEP_BACKUP_SHUTDOWN_RESERVE_MS}
 * for the shutdown itself. 0 when the budget is below
 * {@link SLEEP_BACKUP_MIN_BUDGET_MS} or the clock's start is unknown.
 *
 * `clockStart` is the start of the hours the server sleeps by
 * (`idleClockOf`): its VM's start, or for Flex its paid hours. It lies in
 * the future when a Flex server's next hour is already paid.
 */
export function sleepBackupBudgetMs(
	clockStart: Date | null | undefined,
	now: number
): number {
	if (!clockStart) {
		return 0;
	}
	const start = new Date(clockStart).getTime();
	const hours = Math.max(1, Math.ceil((now - start) / BILLED_HOUR_MS));
	const left = start + hours * BILLED_HOUR_MS - now;
	const budget = Math.min(
		SLEEP_BACKUP_MAX_BUDGET_MS,
		left - SLEEP_BACKUP_SHUTDOWN_RESERVE_MS
	);
	return budget >= SLEEP_BACKUP_MIN_BUDGET_MS ? budget : 0;
}

/** `Before sleep 2026-11-28 21:40 UTC`. */
export function sleepBackupName(now: number): string {
	return `Before sleep ${new Date(now).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export function isAutoSleepBackup(backup: Pick<Backup, "scheduleId">): boolean {
	return backup.scheduleId === AUTO_SLEEP_BACKUP_SCHEDULE_ID;
}

/** The newest ready backup of any kind; null without one. */
export function lastReadyBackup(backups: readonly Backup[]): Backup | null {
	const [last] = backups
		.filter((backup) => backup.status === "ready")
		.sort((a, b) => b.createdAt - a.createdAt);
	return last ?? null;
}

/** Ready automatic backups, newest first. */
export function readyAutoBackups(backups: readonly Backup[]): Backup[] {
	return backups
		.filter((backup) => isAutoSleepBackup(backup) && backup.status === "ready")
		.sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Automatic backups to delete BEFORE creating a new one so that at least
 * {@link OWNER_FREE_SLOTS} slot stays free after it, oldest first. Null
 * when the automatic backups alone cannot make room (the owner's and the
 * schedules' backups are never deleted).
 */
export function autoBackupsToFree(backups: readonly Backup[]): Backup[] | null {
	const used = backups.filter((backup) => backup.status !== "failed").length;
	const excess = used + 1 - (AGENT_MAX_BACKUPS - OWNER_FREE_SLOTS);
	if (excess <= 0) {
		return [];
	}
	const oldestFirst = readyAutoBackups(backups).reverse();
	return oldestFirst.length >= excess ? oldestFirst.slice(0, excess) : null;
}

/** Ready automatic backups beyond {@link AUTO_SLEEP_BACKUP_KEEP_LAST}. */
export function autoBackupsToRotate(backups: readonly Backup[]): Backup[] {
	return readyAutoBackups(backups).slice(AUTO_SLEEP_BACKUP_KEEP_LAST);
}

/**
 * Free bytes a backup needs on agents with "disk-events": 1.2x the last
 * ready backup and at least 10% of the Volume (`backupSpaceNeeded` in
 * apps/agent/src/backups.ts).
 */
export function backupSpaceNeeded(
	lastBackupBytes: number,
	totalBytes: number
): number {
	return Math.ceil(
		Math.max(
			lastBackupBytes * BACKUP_FREE_SPACE_FACTOR,
			totalBytes * BACKUP_MIN_FREE_RATIO
		)
	);
}

/** Why the disk can not take a backup now, or null when it can (or is unknown). */
export function diskTooFull(
	stats: { diskTotalBytes: number; diskUsedBytes: number } | null | undefined,
	lastBackupBytes: number
): string | null {
	if (!(stats && stats.diskTotalBytes > 0)) {
		return null;
	}
	const usedPct = (stats.diskUsedBytes / stats.diskTotalBytes) * 100;
	if (usedPct >= DISK_FULL_PERCENT) {
		return `the disk is ${Math.round(usedPct)}% full`;
	}
	const free = stats.diskTotalBytes - stats.diskUsedBytes;
	if (free < backupSpaceNeeded(lastBackupBytes, stats.diskTotalBytes)) {
		return "there is not enough free disk space";
	}
	return null;
}
