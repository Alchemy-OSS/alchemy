import {
	BACKUP_FREE_SPACE_FACTOR,
	BACKUP_MIN_FREE_RATIO,
} from "@alchemy/shared/disk";
import { formatBytes } from "./archive-scan";
import type { DiskUsage } from "./disk";
import { lastLine } from "./util";

/** The free space is looked at each time this much of an archive is written. */
export const BACKUP_SPACE_CHECK_BYTES = 32 * 1024 * 1024;
/** Free space a running backup leaves to the game: 5% of the disk, up to 5 GiB. */
const BACKUP_STOP_FREE_RATIO = 0.05;
const BACKUP_STOP_FREE_MAX_BYTES = 5 * 1024 ** 3;

const TAR_ERROR_LINE = /^tar: /;
const TAR_EXIT_SUMMARY = /Exiting with failure status/;
/** Special files an unprivileged restore cannot (and must not) create. */
const TAR_MKNOD_REFUSED = /Cannot mknod: Operation not permitted/;

/**
 * `find` arguments listing what a backup archives, NUL separated: regular
 * files, directories and symlinks only (device nodes, FIFOs and sockets are
 * skipped, v3 H2), without agent temp files.
 */
export const BACKUP_FIND_ARGS = [
	".",
	"-mindepth",
	"1",
	"(",
	"-name",
	"*.alchemy-upload-*",
	"-o",
	"-name",
	"*.alchemy-tmp-*",
	"-o",
	"-path",
	"./.alchemy-extract-*",
	"-o",
	"-path",
	"./.alchemy-import-*",
	")",
	"-prune",
	"-o",
	"(",
	"-type",
	"f",
	"-o",
	"-type",
	"d",
	"-o",
	"-type",
	"l",
	")",
	"-print0",
] as const;

/**
 * Whether a restore `tar -x` succeeded. Exit 2 is accepted when the only
 * errors are refused device nodes: they are dropped on purpose (v3 H2).
 */
export function restoreTarSucceeded(code: number, stderr: string): boolean {
	if (code === 0) {
		return true;
	}
	if (code !== 2) {
		return false;
	}
	const errors = stderr
		.split("\n")
		.map((line) => line.trim())
		.filter(
			(line) => TAR_ERROR_LINE.test(line) && !TAR_EXIT_SUMMARY.test(line)
		);
	return (
		errors.length > 0 && errors.every((line) => TAR_MKNOD_REFUSED.test(line))
	);
}

/**
 * Free space a new backup needs (v3 H9): 1.2x the last backup, and at
 * least 10% of the Volume.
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

/**
 * Stops a backup that is being written before it takes the last free space
 * from the game (#131). The check before it starts can't catch this: a first
 * backup has no earlier size to go by.
 */
export function assertSpaceLeftForGame(usage: DiskUsage | null): void {
	if (!usage) {
		return;
	}
	const reserve = Math.min(
		usage.totalBytes * BACKUP_STOP_FREE_RATIO,
		BACKUP_STOP_FREE_MAX_BYTES
	);
	if (usage.freeBytes < reserve) {
		throw new Error(
			`Stopped before the disk was full (${formatBytes(usage.freeBytes)} free). Leave large folders out of backups or free up space, then try again`
		);
	}
}

/** Runs `stop` when the time is up, and remembers that it did. */
export function timeLimit(ms: number, stop: () => void) {
	let reached = false;
	const timer = setTimeout(() => {
		reached = true;
		stop();
	}, ms);
	return { clear: () => clearTimeout(timer), reached: () => reached };
}

/** 128 + SIGHUP, SIGINT or SIGTERM: a stop from outside, as in an agent restart. */
const STOPPED_CODES: ReadonlySet<number> = new Set([129, 130, 143]);

/**
 * Why `find` or `tar` failed, in words for the panel (#207). The time limit
 * and a stop come first: what the tool printed before is not the reason then.
 */
export function archiveExitReason(
	tool: "find" | "tar",
	code: number,
	stderr: string,
	limit: { reached: () => boolean }
): string {
	if (limit.reached()) {
		return "Stopped at the time limit";
	}
	if (STOPPED_CODES.has(code)) {
		return "Interrupted";
	}
	return lastLine(stderr) || `${tool} exited ${code}`;
}
