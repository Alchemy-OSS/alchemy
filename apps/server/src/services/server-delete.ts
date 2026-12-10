import { toObjectId } from "@alchemy/db/ids";
import { CrashIncident } from "@alchemy/db/models/crash-incident.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import { InstalledModRecord } from "@alchemy/db/models/installed-mod.model";
import { NotificationChannel } from "@alchemy/db/models/notification-channel.model";
import { NotificationOutbox } from "@alchemy/db/models/notification-outbox.model";
import { Schedule } from "@alchemy/db/models/schedule.model";
import { ServerDatabase } from "@alchemy/db/models/server-database.model";
import { ServerInvite } from "@alchemy/db/models/server-invite.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { TrialAccount } from "@alchemy/db/models/trial-account.model";

import { revokeAddonSubscription } from "../billing/plan-addon-polar";
import { meterServerUntilNow } from "../billing/usage";
import { createLogger, errorMessage } from "../lib/logger";
import type { AppDeps } from "../types";
import { logActivity } from "./activity";

const log = createLogger("server-delete");

/**
 * Names a deleted server gives up (v4 F5): its custom domains (unique
 * platform-wide) and public status page, which needs the vanity label.
 */
const RELEASED_NAMES = {
	customDomains: [],
	"publicStatus.enabled": false,
} as const;

/**
 * Release the names held by servers that are already deleted (custom
 * domains, vanity labels), which pre-v4.1 deletions kept forever. A server
 * still `deleting` gives up its custom domains; its label is released when
 * the destroy job succeeds. Idempotent startup migration.
 */
export async function releaseDeletedServerNames(): Promise<number> {
	const [deleted, deleting] = await Promise.all([
		GameServer.updateMany(
			{
				$or: [
					{ subdomain: { $type: "string" } },
					{ "customDomains.0": { $exists: true } },
				],
				status: "deleted",
			},
			{ $set: RELEASED_NAMES, $unset: { subdomain: "" } }
		).exec(),
		GameServer.updateMany(
			{ "customDomains.0": { $exists: true }, status: "deleting" },
			{ $set: { customDomains: [] } }
		).exec(),
	]);
	return deleted.modifiedCount + deleting.modifiedCount;
}

/** Remove members, invites, schedules, mod records, notification channels and crash incidents of a deleted server. */
async function removeCollaboration(
	deps: Pick<AppDeps, "bus">,
	serverId: string
): Promise<void> {
	const id = toObjectId(serverId);
	const members = await ServerMember.find({ serverId: id })
		.select({ userId: 1 })
		.lean()
		.exec();
	await Promise.all([
		ServerMember.deleteMany({ serverId: id }).exec(),
		ServerInvite.deleteMany({ serverId: id }).exec(),
		Schedule.deleteMany({ serverId: id }).exec(),
		InstalledModRecord.deleteMany({ serverId: id }).exec(),
		NotificationChannel.deleteMany({ serverId: id }).exec(),
		// v7 P1: server data (console tails), not kept past the server.
		CrashIncident.deleteMany({ serverId: id }).exec(),
		// Databases add-on: the engines and their data go with the VM and volume.
		ServerDatabase.deleteMany({ serverId: id }).exec(),
		NotificationOutbox.updateMany(
			{ serverId: id, status: "pending" },
			{ $set: { lastError: "The server was deleted", status: "failed" } }
		).exec(),
		// v4 F10: the owner may start a new trial server later.
		TrialAccount.updateMany(
			{ trialServerId: serverId },
			{ $set: { trialServerId: null } }
		).exec(),
	]);
	for (const member of members) {
		deps.bus.publishAccess(serverId, member.userId, null);
	}
}

/**
 * Delete a server (DELETE /servers/:id and the trial inactivity sweep):
 * cancel billing and queued jobs, remove collaboration, then soft-delete a
 * never-provisioned server at once or queue the destroy job. Idempotent
 * while the deletion is running.
 */
export async function requestServerDeletion(
	deps: Pick<AppDeps, "billing" | "bus" | "queue" | "store">,
	server: GameServerDoc,
	userId: string | null,
	message = "Server deletion requested"
): Promise<GameServerDoc> {
	const { billing, queue, store } = deps;
	const serverId = server._id.toString();
	if (server.status === "deleting") {
		return server;
	}
	// Money review #4: bill usage up to the delete; the buckets stay and the
	// outbox reports them after the server is gone. A failure never blocks
	// the delete: a claimed advance is replayed by the next meter tick.
	if (server.billing?.mode === "usage") {
		await meterServerUntilNow(server._id).catch((error: unknown) =>
			log.error("final usage meter failed", {
				error: errorMessage(error),
				serverId,
			})
		);
	}
	await billing.cancel(server);
	await endPlanAddons(deps, server);
	deps.bus.publishPublicStatusChange([server.subdomain]);
	await queue.cancelQueued(serverId, "Server deleted");
	await removeCollaboration(deps, serverId);
	await logActivity({
		message,
		serverId,
		type: "server.deleted",
		userId,
	});
	const neverProvisioned =
		server.status === "pending_payment" &&
		(await queue.countJobs(serverId)) === 0;
	if (neverProvisioned) {
		// Never provisioned: no DNS records exist, so the names are free now.
		const deleted = await store.update(serverId, {
			$set: {
				...RELEASED_NAMES,
				deletedAt: new Date(),
				desiredState: "deleted",
				status: "deleted",
				statusMessage: null,
			},
			$unset: { subdomain: "" },
		});
		return deleted ?? server;
	}
	// Custom domains live in the customer's DNS and are released at once;
	// the vanity label keeps its platform records until the destroy job
	// removes the stage, so it is released when that succeeds (worker).
	const updated = await store.update(serverId, {
		$set: {
			customDomains: [],
			desiredState: "deleted",
			status: "deleting",
			statusMessage: "Deletion queued",
		},
	});
	await queue.enqueue(serverId, "destroy", { maxAttempts: 5 });
	return updated ?? server;
}

/**
 * The plan add-ons of a deleted server end with it: their subscriptions
 * are revoked and its extra servers are deleted too.
 */
async function endPlanAddons(
	deps: Pick<AppDeps, "billing" | "bus" | "queue" | "store">,
	server: GameServerDoc
): Promise<void> {
	const addons = server.planAddons;
	if (!addons) {
		return;
	}
	await revokeAddonSubscription(
		deps.billing.polar,
		addons?.memorySubscriptionId
	);
	await revokeAddonSubscription(
		deps.billing.polar,
		addons?.serversSubscriptionId
	);
	const extra = await GameServer.find({
		extraServerOf: server._id.toString(),
		status: { $nin: ["deleted", "deleting"] },
	}).exec();
	for (const doc of extra) {
		await requestServerDeletion(deps, doc, null, "Main server deleted");
	}
}
