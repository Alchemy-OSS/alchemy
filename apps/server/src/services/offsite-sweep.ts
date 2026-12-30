import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import {
	DELETED_SERVER_BACKUP_GRACE_DAYS,
	STALE_MULTIPART_UPLOAD_HOURS,
} from "@alchemy/shared/backups-offsite";

import { createLogger, errorMessage } from "../lib/logger";
import type { RecordLean } from "./offsite-backups";
import { settleCutOff } from "./offsite-recovery";
import type { S3Client } from "./s3";

const log = createLogger("offsite-backups");

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

export interface OffsiteSweepResult {
	aborted: number;
	expired: number;
	orphaned: number;
}

interface SweepActions {
	deleteRemote: (serverId: string, record: RecordLean) => Promise<void>;
	/** How long the plan of this server keeps an offsite copy (0: no end). */
	retentionDays: (serverId: string) => Promise<number>;
}

/**
 * The nightly sweep of the offsite bucket (the caller holds the platform
 * lock): copies a restart cut off are settled with the bucket, then expired
 * copies go, copies of servers deleted over
 * DELETED_SERVER_BACKUP_GRACE_DAYS ago, and multipart uploads older than
 * STALE_MULTIPART_UPLOAD_HOURS that no record tracks.
 */
export async function sweepOffsiteStorage(
	s3: S3Client,
	now: Date,
	{ deleteRemote, retentionDays }: SweepActions
): Promise<OffsiteSweepResult> {
	const result: OffsiteSweepResult = { aborted: 0, expired: 0, orphaned: 0 };
	// Before the clean-up below: it aborts uploads that no record tracks.
	await settleCutOff(s3, {}, retentionDays, now);
	const expired = await BackupRecord.find({
		expiresAt: { $lte: now },
		s3Key: { $ne: null },
		uploadedAt: { $ne: null },
	})
		.lean<RecordLean[]>()
		.exec();
	for (const record of expired) {
		await deleteRemote(record.serverId.toString(), record).catch((error) =>
			log.warn("expiring backup failed", { error: errorMessage(error) })
		);
		result.expired += 1;
	}
	const cutoff = new Date(
		now.getTime() - DELETED_SERVER_BACKUP_GRACE_DAYS * DAY_MS
	);
	const deleted = await GameServer.find({
		deletedAt: { $lte: cutoff },
		status: "deleted",
	})
		.select({ _id: 1 })
		.lean()
		.exec();
	for (const server of deleted) {
		// Money review #2: the final backup of a server deleted for
		// non-payment stays until its retention ends (`expiresAt`).
		const owned = {
			$nor: [{ expiresAt: { $gt: now }, keepAfterServerDeleted: true }],
			serverId: server._id,
		};
		const records = await BackupRecord.find(owned).lean<RecordLean[]>().exec();
		for (const record of records) {
			if (record.s3Key) {
				await s3.deleteObject(record.s3Key).catch(() => undefined);
				result.orphaned += 1;
			}
		}
		await BackupRecord.deleteMany(owned).exec();
	}
	const staleBefore = now.getTime() - STALE_MULTIPART_UPLOAD_HOURS * HOUR_MS;
	const uploads = await s3.listMultipartUploads(s3.config.prefix);
	for (const upload of uploads) {
		if (upload.initiated.getTime() > staleBefore) {
			continue;
		}
		const tracked = await BackupRecord.exists({
			status: "uploading",
			uploadId: upload.uploadId,
		}).exec();
		if (!tracked) {
			await s3
				.abortMultipartUpload(upload.key, upload.uploadId)
				.catch(() => undefined);
			result.aborted += 1;
		}
	}
	log.info("backup sweep finished", { ...result });
	return result;
}
