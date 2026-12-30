import { toObjectId } from "@alchemy/db/ids";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";

import { createLogger, errorMessage } from "../lib/logger";
import type { ServerBus } from "../realtime/bus";
import { logActivity } from "./activity";
import type { OffsiteBackupService, RecordLean } from "./offsite-backups";

const log = createLogger("background-restore");

/**
 * The longest a restore request waits before it answers. The proxy in front
 * of the API gives up after about 100 seconds, and an offsite backup can take
 * many minutes to reach the server. The agent itself answers `backup.restore`
 * within 10 seconds, so its refusals still reach the caller.
 */
export const RESTORE_ANSWER_MS = 15_000;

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
 * goes on in the background. A failure before the answer is thrown; a later
 * one goes to the backup's `error` and the activity log.
 */
export async function startRestore(
	deps: RestoreDeps,
	{ answerMs = RESTORE_ANSWER_MS, backupId, server, userId }: RestoreRequest
): Promise<void> {
	let answered = false;
	const run = deps.offsite.restore(server, backupId).catch(async (error) => {
		if (!answered) {
			throw error;
		}
		await noteLateFailure(deps, { backupId, server, userId }, error);
	});
	let timer: ReturnType<typeof setTimeout> | undefined;
	const limit = new Promise<void>((resolve) => {
		timer = setTimeout(() => {
			answered = true;
			resolve();
		}, answerMs);
	});
	try {
		await Promise.race([run, limit]);
	} finally {
		clearTimeout(timer);
	}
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
