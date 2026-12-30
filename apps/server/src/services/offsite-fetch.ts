import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import { isBackupExcludeEmpty } from "@alchemy/shared/backup-exclude";
import {
	FETCH_URL_TTL_SECONDS,
	isAllowedBackupUrl,
} from "@alchemy/shared/backups-offsite";

import { ApiHttpError, conflict, notFound } from "../lib/errors";
import { errorMessage } from "../lib/logger";
import type { TunnelHub } from "../tunnel/hub";
import { RpcError, rpcTimeoutFor } from "../tunnel/rpc";
import type { RecordLean } from "./offsite-backups";
import { cutOffBefore } from "./offsite-recovery";
import type { S3Client } from "./s3";

const ERROR_MAX_CHARS = 500;

export interface FetchDeps {
	hub: Pick<TunnelHub, "call">;
	publish: (serverId: string, record: RecordLean | null) => void;
	s3: S3Client;
}

/**
 * Downloads an offsite copy onto the server (`backup.fetch` with a presigned
 * GET), so it can be restored like a local backup.
 */
export async function fetchRemoteCopy(
	{ hub, publish, s3 }: FetchDeps,
	serverId: string,
	record: RecordLean
): Promise<void> {
	if (!(record.s3Key && record.uploadedAt)) {
		throw notFound("This backup has no offsite copy");
	}
	const url = await s3.presign("GET", record.s3Key, FETCH_URL_TTL_SECONDS);
	if (!isAllowedBackupUrl(url, s3.config)) {
		throw new ApiHttpError(500, "internal", "Refusing a non-bucket backup URL");
	}
	const save = async (filter: object, set: object) => {
		const saved = await BackupRecord.findOneAndUpdate(
			{ _id: record._id, ...filter },
			{ $set: { ...set, updatedAt: new Date() } },
			{ returnDocument: "after" }
		)
			.lean<RecordLean>()
			.exec();
		publish(serverId, saved);
		return saved;
	};
	// One download at a time. One that a restart of the API cut off is
	// taken over once its call would have timed out.
	const claim = {
		$or: [
			{ status: { $ne: "fetching" } },
			{ updatedAt: { $lt: cutOffBefore("fetching", new Date()) } },
		],
	};
	if (!(await save(claim, { error: null, status: "fetching" }))) {
		throw conflict("This backup is already being restored");
	}
	const local = { error: null, location: "both", status: "ready" };
	const { exclude } = record;
	try {
		const backup = await hub.call(
			serverId,
			"backup.fetch",
			{
				createdAt: new Date(record.createdAt).getTime(),
				...(exclude && !isBackupExcludeEmpty(exclude) ? { exclude } : {}),
				id: record.backupId,
				name: record.name,
				...(record.scheduleId ? { scheduleId: record.scheduleId } : {}),
				...(record.sha256 ? { sha256: record.sha256 } : {}),
				sizeBytes: record.sizeBytes,
				url,
			},
			{ timeoutMs: rpcTimeoutFor("backup.fetch") }
		);
		await save(
			{},
			{
				...local,
				localVerifiedAt: new Date(),
				sha256: backup.sha256 ?? record.sha256,
			}
		);
	} catch (error) {
		if (error instanceof RpcError && error.code === "already_exists") {
			// The server already has the backup: the record is local again.
			await save({}, { ...local, localVerifiedAt: new Date() });
			return;
		}
		// Not when the server has listed the finished file in the meantime.
		await save(
			{ location: "remote" },
			{
				error: `Download to the server failed: ${errorMessage(error).slice(0, ERROR_MAX_CHARS)}`,
				status: "ready",
			}
		);
		throw error;
	}
}
