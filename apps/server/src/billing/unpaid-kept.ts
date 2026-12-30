import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	GameServer,
	type GameServerFields,
	GONE_SERVER_STATUSES,
} from "@alchemy/db/models/game-server.model";
import type { Types } from "mongoose";

import { createLogger } from "../lib/logger";
import type { JobQueue } from "../provisioner/queue";
import { logActivity } from "../services/activity";
import { UNPAID_CLOCK_CLEARED } from "./unpaid-grace";
import { UNPAID_PLAN_REASON } from "./unpaid-plan";

/**
 * Suspended servers that are never deleted for not being paid: the ones
 * `stopUnpaidServers` stopped with the promise that their files are kept.
 * Their owner never agreed to pay, so no deletion date may be set.
 *
 * `billing.unpaidKept` says it. Before that mark existed the grace sweep
 * started its clock on them too; this settles every suspended server that
 * has no mark yet, once, before the sweep looks at any of them.
 */

const log = createLogger("billing.unpaid-kept");

const KEPT_MESSAGE = `Server suspended: ${UNPAID_PLAN_REASON}`;

type Unsettled = Pick<
	GameServerFields,
	"billing" | "status" | "statusMessage"
> & { _id: Types.ObjectId };

/** Suspended, still there and without an answer to "may it be deleted?". */
const UNSETTLED: Record<string, unknown> = {
	adopted: null,
	"billing.unpaidKept": null,
	status: { $nin: GONE_SERVER_STATUSES },
	suspendedAt: { $ne: null },
};

/** Whether the server's last suspension promised to keep its files. */
async function promisedToKeep(server: Unsettled): Promise<boolean> {
	if (server.statusMessage === `Suspended: ${UNPAID_PLAN_REASON}`) {
		return true;
	}
	const last = await ActivityLog.findOne({
		serverId: server._id,
		type: "billing.suspended",
	})
		.sort({ createdAt: -1 })
		.select({ message: 1 })
		.lean()
		.exec();
	return last?.message === KEPT_MESSAGE;
}

/**
 * Marks the suspended servers that have no mark yet and takes back the
 * deletion of the ones that must be kept. Returns how many are kept. An
 * error stops the sweep behind it, so nothing is deleted unchecked.
 */
export async function settleKeptServers(deps: {
	queue: Pick<JobQueue, "cancelQueued" | "enqueue">;
}): Promise<number> {
	const servers = await GameServer.find(UNSETTLED)
		.select({ billing: 1, status: 1, statusMessage: 1 })
		.lean<Unsettled[]>()
		.exec();
	let kept = 0;
	for (const server of servers) {
		const keep = await promisedToKeep(server);
		const settled = await GameServer.updateOne(
			{ ...UNSETTLED, _id: server._id },
			{
				$set: {
					...(keep ? UNPAID_CLOCK_CLEARED : {}),
					"billing.unpaidKept": keep,
				},
			}
		).exec();
		if (keep && settled.modifiedCount === 1) {
			kept += 1;
			await takeBackDeletion(deps, server);
		}
	}
	if (kept > 0) {
		log.warn("suspended servers are kept, no deletion date", { kept });
	}
	return kept;
}

/** Tells the owner, and puts a server woken for its last backup to sleep. */
async function takeBackDeletion(
	deps: { queue: Pick<JobQueue, "cancelQueued" | "enqueue"> },
	server: Unsettled
): Promise<void> {
	const serverId = server._id.toString();
	if (server.billing?.unpaidFinalBackup) {
		await deps.queue.cancelQueued(serverId, "The server is kept");
		await deps.queue.enqueue(serverId, "hibernate");
	}
	if (server.billing?.unpaidSince) {
		await logActivity({
			message:
				"The announced deletion is taken back: this server and its files are kept",
			serverId,
			type: "billing.deletion_canceled",
		});
	}
}
