import { toObjectId } from "@alchemy/db/ids";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";

import { answerWithin } from "../lib/answer-within";
import { createLogger, errorMessage } from "../lib/logger";
import type { ServerBus } from "../realtime/bus";
import { logActivity } from "./activity";
import type { OffsiteBackupService, RecordLean } from "./offsite-backups";

const log = createLogger("background-restore");

const ERROR_MAX_CHARS = 500;

export interface RestoreRequest {
	/** Shorter in tests. */
	answerMs?: number;
	backupId: string;
	server: GameServerDoc;
	userId: string;
}

interface RestoreDeps {
	bus: Pick<ServerBus, "publish">;
	offsite: Pick<OffsiteBackupService, "restore" | "toDto">;
}

/**
 * Start a restore and answer once it is done, or after `answerMs` while it
 * goes on in the background: an offsite backup can take many minutes to reach
 * the server. The agent answers `backup.restore` within 10 seconds, so its
 * refusals still reach the caller. A failure before the answer is thrown; a
 * later one goes to the backup's `error` and the activity log.
 */
export async function startRestore(
	deps: RestoreDeps,
	{ answerMs, backupId, server, userId }: RestoreRequest
): Promise<void> {
	const restore = deps.offsite.restore(server, backupId).then(() => true);
	if (await answerWithin(restore, answerMs)) {
		return;
	}
	restore.catch((error) =>
		noteLateFailure(deps, { backupId, server, userId }, error)
	);
}

/** Never throws: nobody waits for this restore any more. */
async function noteLateFailure(
	deps: RestoreDeps,
	{ backupId, server, userId }: RestoreRequest,
	error: unknown
): Promise<void> {
	const serverId = server._id.toString();
	const message = errorMessage(error).slice(0, ERROR_MAX_CHARS);
	log.warn("restore failed in the background", {
		backupId,
		error: message,
		serverId,
	});
	try {
		const filter = { backupId, serverId: toObjectId(serverId) };
		// A failed download has already put its own reason on the record.
		const marked = await BackupRecord.findOneAndUpdate(
			{ ...filter, error: null, status: "ready" },
			{
				$set: { error: `Restore failed: ${message}`, updatedAt: new Date() },
			},
			{ returnDocument: "after" }
		)
			.lean<RecordLean>()
			.exec();
		if (marked) {
			deps.bus.publish(serverId, {
				deleted: false,
				record: deps.offsite.toDto(marked),
				type: "backupRecord",
			});
		}
		const record =
			marked ?? (await BackupRecord.findOne(filter).lean<RecordLean>().exec());
		await logActivity({
			message: `Restoring backup "${record?.name ?? backupId}" failed: ${message}`,
			metadata: { backupId, failed: true },
			serverId,
			type: "backup.restore",
			userId,
		});
	} catch (noteError) {
		log.warn("could not note a failed restore", {
			backupId,
			error: errorMessage(noteError),
			serverId,
		});
	}
}
