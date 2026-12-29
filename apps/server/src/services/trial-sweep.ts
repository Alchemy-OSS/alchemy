import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import {
	acquirePlatformLock,
	releasePlatformLock,
} from "@alchemy/db/models/platform-lock.model";
import { renderIdleServerDeletion } from "@alchemy/email/templates/idle-server-deletion";
import { TRIAL } from "@alchemy/shared/trial";

import { serverBrand } from "../lib/brand";
import { addressed, emailBrand } from "../lib/email";
import { createLogger, errorMessage } from "../lib/logger";
import { logActivity } from "./activity";
import { requestServerDeletion } from "./server-delete";
import { DAY_MS, MINUTE_MS, type TrialServiceDeps } from "./trial-shared";
import { findUser } from "./users";

const log = createLogger("trial-sweep");

const TRIAL_SWEEP_LOCK = "trial-sweep";
const SWEEP_LEASE_MS = 30 * MINUTE_MS;

/**
 * Warn about and delete trial servers unused for TRIAL.inactiveDeleteDays
 * (hibernated, no running minute), never adopted ones. Runs under a
 * platform lock.
 */
export async function sweepInactiveTrials(
	deps: TrialServiceDeps,
	instanceId: string,
	now: Date
): Promise<{ deleted: number; warned: number }> {
	const result = { deleted: 0, warned: 0 };
	if (
		!(await acquirePlatformLock(
			TRIAL_SWEEP_LOCK,
			instanceId,
			SWEEP_LEASE_MS,
			now
		))
	) {
		return result;
	}
	try {
		const warnBefore = new Date(
			now.getTime() -
				(TRIAL.inactiveDeleteDays - TRIAL.deletionWarningDays) * DAY_MS
		);
		const deleteBefore = new Date(
			now.getTime() - TRIAL.inactiveDeleteDays * DAY_MS
		);
		const idle = await GameServer.find({
			adopted: null,
			status: { $in: ["hibernated", "suspended", "error"] },
			"trial.active": true,
			"trial.lastActiveAt": { $lte: warnBefore },
		}).exec();
		for (const server of idle) {
			const lastActive = new Date(server.trial?.lastActiveAt ?? now);
			if (lastActive <= deleteBefore) {
				try {
					await requestServerDeletion(
						deps,
						server,
						null,
						`Free trial server deleted after ${TRIAL.inactiveDeleteDays} days without use`
					);
					result.deleted += 1;
				} catch (error) {
					// Refused (its final usage meter failed): the next sweep
					// tries again; the other servers are still swept.
					log.error("trial server deletion failed", {
						error: errorMessage(error),
						serverId: server._id.toString(),
					});
				}
			} else if (!server.trial?.deletionWarnedAt) {
				await warn(
					deps,
					server,
					new Date(lastActive.getTime() + TRIAL.inactiveDeleteDays * DAY_MS),
					now
				);
				result.warned += 1;
			}
		}
	} finally {
		await releasePlatformLock(TRIAL_SWEEP_LOCK, instanceId).catch(
			() => undefined
		);
	}
	return result;
}

async function warn(
	deps: TrialServiceDeps,
	server: GameServerDoc,
	deletionAt: Date,
	now: Date
): Promise<void> {
	const serverId = server._id.toString();
	const claimed = await GameServer.updateOne(
		{ _id: server._id, "trial.deletionWarnedAt": null },
		{ $set: { "trial.deletionWarnedAt": now } }
	).exec();
	if (claimed.modifiedCount !== 1) {
		return;
	}
	const day = deletionAt.toISOString().slice(0, 10);
	const message = `"${server.name}" will be deleted on ${day} because it has not been used. Wake it once to keep it.`;
	await logActivity({
		message,
		metadata: { deletionAt: deletionAt.toISOString() },
		serverId,
		type: "server.deletion_scheduled",
	});
	const owner = await findUser(server.userId);
	if (owner?.email && deps.email) {
		const rendered = await renderIdleServerDeletion({
			brand: emailBrand(serverBrand(), deps.config.publicWebUrl),
			deletionAt,
			serverName: server.name,
			serverUrl: `${deps.config.publicWebUrl}/servers/${serverId}`,
		});
		await deps.email.send(addressed(rendered, owner.email));
	}
}
