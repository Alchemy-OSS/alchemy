import { toObjectId } from "@alchemy/db/ids";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import type { BackupRecordDto } from "@alchemy/shared/backups-offsite";

import { answerWithin } from "../lib/answer-within";
import { ApiHttpError } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import type { ServerBus } from "../realtime/bus";
import { logActivity } from "./activity";
import type { OffsiteBackupService, RecordLean } from "./offsite-backups";

const log = createLogger("background-offsite-copy");

const ERROR_MAX_CHARS = 500;

export interface OffsiteCopyRequest {
	/** Shorter in tests. */
	answerMs?: number;
	backupId: string;
	serverId: string;
	userId: string;
}

interface OffsiteCopyDeps {
	bus: Pick<ServerBus, "publish">;
	offsite: Pick<OffsiteBackupService, "toDto" | "toDtos" | "upload">;
}

/**
 * Copy a local backup offsite and answer with its record once it is done, or
 * after `answerMs` (`status: "uploading"`) while it goes on in the
 * background. A failure before the answer is thrown; a later one goes to the
 * backup's `error` and the activity log.
 */
export async function startOffsiteCopy(
	deps: OffsiteCopyDeps,
	{ answerMs, backupId, serverId, userId }: OffsiteCopyRequest
): Promise<BackupRecordDto> {
	const copy = deps.offsite.upload(serverId, backupId, {
		reason: "manual",
		userId,
	});
	const done = await answerWithin(copy, answerMs);
	if (done) {
		return done;
	}
	const record = await BackupRecord.findOne({
		backupId,
		serverId: toObjectId(serverId),
	})
		.lean<RecordLean>()
		.exec();
	const [dto] = record ? await deps.offsite.toDtos([record]) : [];
	if (!dto) {
		// Nothing to answer with yet: the server has not listed this backup.
		return await copy;
	}
	copy.catch((error) =>
		noteOffsiteCopyFailure(deps, { backupId, serverId }, error)
	);
	return dto;
}

/** Whether the copy was refused with this error code. */
const refusedWith = (error: unknown, code: string) =>
	error instanceof ApiHttpError && error.code === code;

/**
 * For a copy nobody waits for (any more); never throws. A failed upload has
 * already put its reason on the record and in the activity log; this is for a
 * copy that failed before its upload began, for example because every place
 * was taken meanwhile (#198).
 */
export async function noteOffsiteCopyFailure(
	deps: {
		bus: OffsiteCopyDeps["bus"];
		offsite: Pick<OffsiteBackupService, "toDto">;
	},
	{ backupId, serverId }: Pick<OffsiteCopyRequest, "backupId" | "serverId">,
	error: unknown
): Promise<void> {
	if (refusedWith(error, "busy")) {
		// Another copy of the same backup runs: its end is noted there.
		return;
	}
	const message = errorMessage(error).slice(0, ERROR_MAX_CHARS);
	log.warn("offsite copy failed in the background", {
		backupId,
		error: message,
		serverId,
	});
	try {
		const marked = await BackupRecord.findOneAndUpdate(
			{
				backupId,
				error: null,
				serverId: toObjectId(serverId),
				status: "ready",
			},
			{
				$set: {
					error: `Offsite copy failed: ${message}`,
					updatedAt: new Date(),
				},
			},
			{ returnDocument: "after" }
		)
			.lean<RecordLean>()
			.exec();
		if (!marked) {
			return;
		}
		deps.bus.publish(serverId, {
			deleted: false,
			record: deps.offsite.toDto(marked),
			type: "backupRecord",
		});
		if (refusedWith(error, "backup_storage_full")) {
			// `assertRoom` has told the owner, once per full period.
			return;
		}
		await logActivity({
			message: `Offsite copy of backup "${marked.name}" failed: ${message}`,
			metadata: { backupId, offsite: true },
			serverId,
			type: "backup.failed",
		});
	} catch (noteError) {
		log.warn("could not note a failed offsite copy", {
			backupId,
			error: errorMessage(noteError),
			serverId,
		});
	}
}
