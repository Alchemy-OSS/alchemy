import { toObjectId } from "@alchemy/db/ids";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import type { Types } from "mongoose";

import { createLogger, errorMessage } from "../lib/logger";
import { rpcTimeoutFor } from "../tunnel/rpc";
import type { RecordLean } from "./offsite-backups";
import type { ObjectInfo, S3Client } from "./s3";

/**
 * Offsite copies and downloads that a restart of the API cut off (#186,
 * #187). `s3Key` is written before an upload starts, so only `uploadedAt`
 * proves a finished copy. What the records do not know is asked from the
 * bucket, and nothing here deletes a record or an object.
 */

const log = createLogger("offsite-recovery");

const DAY_MS = 24 * 60 * 60_000;
/** Saving the end of a call takes seconds; the clocks of two machines differ a bit. */
const CUT_OFF_GRACE_MS = 5 * 60_000;
/** Unproven copies checked in one go (each is one small request). */
const MAX_CHECKS = 100;

/** An upload or a download of the record runs, as far as we know. */
const IN_FLIGHT = ["uploading", "fetching"] as const;
type InFlightStatus = (typeof IN_FLIGHT)[number];

const CUT_OFF_ERROR: Record<InFlightStatus, string> = {
	fetching: "The download to the server was interrupted. Restore it again.",
	uploading: "The offsite copy was interrupted. Copy it offsite again.",
};

/** Records of one server, or of every server. */
export interface RecoveryScope {
	serverId?: string;
}

function scopeFilter({ serverId }: RecoveryScope): {
	serverId?: Types.ObjectId;
} {
	return serverId === undefined ? {} : { serverId: toObjectId(serverId) };
}

export function isInFlight(record: Pick<RecordLean, "status">): boolean {
	return IN_FLIGHT.some((status) => status === record.status);
}

/** A finished offsite copy; an `s3Key` alone is only the start of one. */
export function hasOffsiteCopy(
	record: Pick<RecordLean, "s3Key" | "uploadedAt">
): boolean {
	return Boolean(record.s3Key && record.uploadedAt);
}

/**
 * Whether the list shows this record. Without a local copy and without a
 * finished offsite copy there is nothing to download or restore.
 */
export function isListed(
	record: Pick<RecordLean, "location" | "s3Key" | "status" | "uploadedAt">
): boolean {
	return (
		record.location !== "remote" || hasOffsiteCopy(record) || isInFlight(record)
	);
}

/**
 * Since when an upload or a download must have shown no sign of life to be
 * cut off: its call to the agent has timed out by then. `updatedAt` is the
 * start of a download and the last finished batch of an upload. Until then it
 * can still run, also in another API process during a release.
 */
export function cutOffBefore(status: InFlightStatus, now: Date): Date {
	const callMs = rpcTimeoutFor(
		status === "fetching" ? "backup.fetch" : "backup.upload"
	);
	return new Date(now.getTime() - callMs - CUT_OFF_GRACE_MS);
}

/**
 * Gives records whose upload or download was cut off back to the user. The
 * `s3Key` stays: whether the copy was finished is for the bucket to say.
 */
async function releaseCutOffCopies(
	scope: RecoveryScope,
	now: Date
): Promise<void> {
	for (const status of IN_FLIGHT) {
		await BackupRecord.updateMany(
			{
				...scopeFilter(scope),
				status,
				updatedAt: { $lt: cutOffBefore(status, now) },
			},
			{
				$set: {
					error: CUT_OFF_ERROR[status],
					status: "ready",
					updatedAt: now,
					uploadId: null,
				},
			}
		).exec();
	}
}

/** What the record says once the bucket has answered. */
function settledFields(
	record: RecordLean,
	object: ObjectInfo | null,
	retentionDays: number,
	now: Date
): Record<string, unknown> {
	if (!object) {
		return { s3Key: null };
	}
	const local = record.localVerifiedAt && record.location !== "remote";
	return {
		error: null,
		// Counted from today: a copy that is found again is not expired at once.
		expiresAt:
			retentionDays > 0
				? new Date(now.getTime() + retentionDays * DAY_MS)
				: null,
		location: local ? "both" : "remote",
		offsiteRequested: false,
		updatedAt: now,
		uploadedAt: object.lastModified ?? record.updatedAt,
	};
}

/**
 * An `s3Key` without `uploadedAt` that nobody works on any more: the upload
 * was cut off before its end, or after the end but before it was saved. The
 * bucket decides. In doubt (no answer, another size) the record stays as it
 * is and is asked about again later. Returns the record as it is now.
 */
export async function settleUnprovenCopy(
	s3: Pick<S3Client, "objectInfo">,
	record: RecordLean,
	retentionDays: number,
	now = new Date()
): Promise<RecordLean> {
	if (!record.s3Key || record.uploadedAt || isInFlight(record)) {
		return record;
	}
	const context = {
		backupId: record.backupId,
		serverId: record.serverId.toString(),
	};
	let object: ObjectInfo | null;
	try {
		object = await s3.objectInfo(record.s3Key);
	} catch (error) {
		log.warn("could not check an unfinished offsite copy", {
			...context,
			error: errorMessage(error),
		});
		return record;
	}
	if (object && object.sizeBytes !== record.sizeBytes) {
		log.warn("an unfinished offsite copy has another size", {
			...context,
			objectBytes: object.sizeBytes,
			recordBytes: record.sizeBytes,
		});
		return record;
	}
	const settled = await BackupRecord.findOneAndUpdate(
		{
			_id: record._id,
			s3Key: record.s3Key,
			status: { $nin: [...IN_FLIGHT] },
			uploadedAt: null,
		},
		{ $set: settledFields(record, object, retentionDays, now) },
		{ returnDocument: "after" }
	)
		.lean<RecordLean>()
		.exec();
	if (settled) {
		log.info("settled an unfinished offsite copy", {
			...context,
			finished: object !== null,
		});
		return settled;
	}
	// A new upload, or another process, was faster.
	const current = await BackupRecord.findById(record._id)
		.lean<RecordLean>()
		.exec();
	return current ?? record;
}

/** {@link settleUnprovenCopy} for every such record of the scope. */
async function settleUnprovenCopies(
	s3: Pick<S3Client, "objectInfo">,
	scope: RecoveryScope,
	retentionDays: (serverId: string) => number | Promise<number>,
	now: Date
): Promise<void> {
	const records = await BackupRecord.find({
		...scopeFilter(scope),
		s3Key: { $ne: null },
		status: { $nin: [...IN_FLIGHT] },
		uploadedAt: null,
	})
		.limit(MAX_CHECKS)
		.lean<RecordLean[]>()
		.exec();
	await Promise.all(
		records.map(async (record) =>
			settleUnprovenCopy(
				s3,
				record,
				await retentionDays(record.serverId.toString()),
				now
			)
		)
	);
}

/**
 * Gives back what a restart cut off, and asks the bucket which unproven
 * copies are finished. Runs for a server's list and nightly for every server.
 */
export async function settleCutOff(
	s3: Pick<S3Client, "objectInfo"> | null,
	scope: RecoveryScope,
	retentionDays: (serverId: string) => number | Promise<number>,
	now = new Date()
): Promise<void> {
	await releaseCutOffCopies(scope, now);
	if (s3) {
		await settleUnprovenCopies(s3, scope, retentionDays, now);
	}
}

/**
 * Local copies the agent no longer lists: keep the remote copy, drop the
 * rest. A copy that is not proven yet is no offsite copy, but its record
 * stays until the bucket has answered ({@link settleUnprovenCopy}).
 */
export async function forgetMissingLocal(
	serverId: string,
	present: readonly string[]
): Promise<void> {
	const id = toObjectId(serverId);
	const gone = { backupId: { $nin: [...present] }, serverId: id };
	await BackupRecord.deleteMany({
		...gone,
		s3Key: null,
		status: { $nin: [...IN_FLIGHT] },
	}).exec();
	await BackupRecord.updateMany(
		{
			...gone,
			$or: [
				{ uploadedAt: { $ne: null } },
				{ status: { $nin: [...IN_FLIGHT] } },
			],
			localVerifiedAt: { $ne: null },
			s3Key: { $ne: null },
		},
		{ $set: { localVerifiedAt: null, location: "remote" } }
	).exec();
}
