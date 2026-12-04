import {
	BACKUP_FREE_SPACE_FACTOR,
	BACKUP_MIN_FREE_RATIO,
} from "@alchemy/shared/disk";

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
