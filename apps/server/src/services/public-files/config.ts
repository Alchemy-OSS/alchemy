import { join } from "node:path";

import { parseBackupS3Config } from "@alchemy/shared/backups-offsite";

import { createLocalPublicFileDriver } from "./local";
import { createS3PublicFileDriver, type PublicFilesS3Config } from "./s3";
import type { PublicFileDriver } from "./types";

/** Key prefix inside the bucket when `PUBLIC_FILES_S3_PREFIX` is unset. */
export const DEFAULT_PUBLIC_FILES_S3_PREFIX = "public-files/";
/** Folder of the local driver under `LOCAL_DATA_ROOT`. */
export const LOCAL_PUBLIC_FILES_FOLDER = "public-files";

const SETTINGS = [
	"ACCESS_KEY_ID",
	"BUCKET",
	"ENDPOINT",
	"FORCE_PATH_STYLE",
	"PREFIX",
	"REGION",
	"SECRET_ACCESS_KEY",
] as const;

/**
 * The public files bucket from `PUBLIC_FILES_S3_*`, or null when none of
 * the required settings is there (the local driver is used). The settings
 * mirror `BACKUP_S3_*` one for one and are checked by the same parser: a
 * partial set, a bad endpoint or a bad bucket name throws, so a typo fails
 * the start instead of quietly storing files on the local disk.
 */
export function parsePublicFilesS3Config(
	env: Record<string, string | undefined>
): PublicFilesS3Config | null {
	const mapped: Record<string, string | undefined> = {};
	for (const name of SETTINGS) {
		const value = env[`PUBLIC_FILES_S3_${name}`];
		mapped[`BACKUP_S3_${name}`] = value?.trim() ? value.trim() : undefined;
	}
	const hasBucketSettings = SETTINGS.some(
		(name) => name !== "PREFIX" && mapped[`BACKUP_S3_${name}`]
	);
	if (hasBucketSettings && !mapped.BACKUP_S3_PREFIX) {
		mapped.BACKUP_S3_PREFIX = DEFAULT_PUBLIC_FILES_S3_PREFIX;
	}
	try {
		return parseBackupS3Config(mapped);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(
			message
				.replaceAll("BACKUP_S3_", "PUBLIC_FILES_S3_")
				.replace("Offsite backups are", "The public files bucket is")
		);
	}
}

/** The driver for the given settings: the bucket when configured, else the local folder. */
export function createPublicFileDriver(options: {
	fetchImpl?: typeof fetch;
	localDataRoot: string;
	s3: PublicFilesS3Config | null;
}): PublicFileDriver {
	return options.s3
		? createS3PublicFileDriver(options.s3, options.fetchImpl)
		: createLocalPublicFileDriver(
				join(options.localDataRoot, LOCAL_PUBLIC_FILES_FOLDER)
			);
}
