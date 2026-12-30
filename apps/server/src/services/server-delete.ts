import { isAdopted } from "@alchemy/db/adopted";
import { toObjectId } from "@alchemy/db/ids";
import { CrashIncident } from "@alchemy/db/models/crash-incident.model";
import { DiscordWake } from "@alchemy/db/models/discord-wake.model";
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
import { WakeLink } from "@alchemy/db/models/wake-link.model";
import { PLAN_ADDON_IDS } from "@alchemy/shared/plan-addons";
import type { Types } from "mongoose";

import { endAddonSubscription } from "../billing/plan-addon-polar";
import { meterServerUntilNow } from "../billing/usage";
import { ADOPTED_SERVER_CODE } from "../lib/adopted";
import { conflict, serviceUnavailable } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import type { AppDeps } from "../types";
import { accountEvent } from "./account-events";
import { logActivity } from "./activity";
import { endFastDl } from "./fastdl/service";
import { addonMoney } from "./plan-addons-settle";

const log = createLogger("server-delete");

/**
 * Names a deleted server gives up (v4 F5): its custom domains (unique
 * platform-wide) and public status page, which needs the vanity label.
 */
export const RELEASED_NAMES = {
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

/** Tries of the final usage meter before a delete. */
export const FINAL_METER_TRIES = 3;
/** Wait after a failed try, times the try number (1 s, then 2 s). */
const FINAL_METER_RETRY_MS = 1000;

/**
 * Money review #4 and Security LOW: bill a usage server up to now before it
 * is deleted. Once deleting, it leaves the billed statuses and the minutes
 * since the last tick could never be claimed again, so a failure is tried
 * again here and, if every try fails, the delete is refused (503) instead
 * of dropping those minutes. The caller tries again: the user, the unpaid
 * and trial sweeps on their next run, account deletion's stuck-teardown
 * retry. A claimed advance that was not finished is replayed by the next
 * meter tick.
 */
export async function meterBeforeDelete(
	serverId: Types.ObjectId,
	options: {
		meter?: typeof meterServerUntilNow;
		sleep?: (ms: number) => Promise<void>;
	} = {}
): Promise<void> {
	const meter = options.meter ?? meterServerUntilNow;
	const sleep =
		options.sleep ??
		((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
	for (let attempt = 1; ; attempt += 1) {
		try {
			await meter(serverId);
			return;
		} catch (error) {
			log.error("final usage meter failed", {
				attempt,
				error: errorMessage(error),
				serverId: serverId.toString(),
			});
			if (attempt >= FINAL_METER_TRIES) {
				throw serviceUnavailable(
					"The server's usage could not be billed up to now, so it was not deleted. Try again in a minute.",
					"usage_meter_failed"
				);
			}
			await sleep(FINAL_METER_RETRY_MS * attempt);
		}
	}
}

/** Remove members, invites, schedules, mod records, notification channels, crash incidents and public files of a deleted server. */
export async function removeCollaboration(
	deps: Pick<AppDeps, "bus" | "fastDl">,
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
		WakeLink.deleteMany({ serverId: id }).exec(),
		DiscordWake.deleteMany({ serverId: id }).exec(),
		// #81: the address answers 404 from here on; a run removes the files.
		endFastDl(serverId),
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
	deps.fastDl?.request(serverId);
	for (const member of members) {
		deps.bus.publishAccess(serverId, member.userId, null);
	}
}

/**
 * Delete a server (DELETE /servers/:id and the trial inactivity sweep):
 * claim it as `deleting` for the owner it was loaded for, cancel billing
 * and queued jobs, remove collaboration, then soft-delete a
 * never-provisioned server at once or queue the destroy job. Idempotent
 * while the deletion is running. 409 when the server changed owner since
 * it was loaded (nothing is deleted or cancelled then).
 *
 * 409 `adopted_server` for an adopted server, before anything is metered,
 * canceled or queued: Alchemy did not create that machine, so it never
 * destroys it. An operator detaches it instead (`admin-adopted.ts`).
 */
export async function requestServerDeletion(
	deps: Pick<AppDeps, "billing" | "bus" | "queue" | "store">,
	server: GameServerDoc,
	userId: string | null,
	message = "Server deletion requested",
	meterOptions: Parameters<typeof meterBeforeDelete>[1] = {}
): Promise<GameServerDoc> {
	const { billing, queue, store } = deps;
	const serverId = server._id.toString();
	if (isAdopted(server)) {
		throw conflict(
			"Adopted servers cannot be deleted here. An Alchemy operator must detach it",
			ADOPTED_SERVER_CODE
		);
	}
	if (server.status === "deleting") {
		return server;
	}
	// Money review #4: bill usage up to the delete; the buckets stay and the
	// outbox reports them after the server is gone. Tried again on a
	// failure; when every try fails the delete is refused, not the minutes
	// dropped (`meterBeforeDelete`). INFO-1: the main server and every extra
	// server are metered before anything is cancelled, revoked or deleted,
	// so a failed meter leaves all of them billed and in place.
	const extras = await liveExtraServers(server);
	for (const doc of [server, ...extras]) {
		if (doc.billing?.mode === "usage") {
			await meterBeforeDelete(doc._id, meterOptions);
		}
	}
	const neverProvisioned =
		server.status === "pending_payment" &&
		(await queue.countJobs(serverId)) === 0;
	// Security LOW 2: claimed first, on the owner it was loaded for. A paid
	// handover that moved it in between (whose switch refuses a deleting
	// server) wins: the new owner's server is not deleted, and the billing
	// of the old binding is left to that handover's settlement.
	// Custom domains live in the customer's DNS and are released at once;
	// the vanity label keeps its platform records until the destroy job
	// removes the stage, so it is released when that succeeds (worker).
	const claimed = await store.update(
		serverId,
		{
			$set: {
				customDomains: [],
				desiredState: "deleted",
				status: "deleting",
				statusMessage: "Deletion queued",
			},
		},
		{ status: { $nin: ["deleted", "deleting"] }, userId: server.userId }
	);
	if (!claimed) {
		return await claimMissed(serverId, server);
	}
	try {
		// #265: as claimed, with a payment bound since the server was read.
		await billing.cancel(claimed);
		await endPlanAddons(deps, server, extras, meterOptions);
		deps.bus.publishPublicStatusChange([server.subdomain]);
		await queue.cancelQueued(serverId, "Server deleted");
		await removeCollaboration(deps, serverId);
		await logActivity({
			message,
			serverId,
			type: "server.deleted",
			userId,
		});
	} catch (error) {
		// Released, so a retry (the account deletion sweep) runs it again.
		await store.update(
			serverId,
			{
				$set: {
					customDomains: server.customDomains ?? [],
					desiredState: server.desiredState,
					status: server.status,
					statusMessage: server.statusMessage ?? null,
				},
			},
			{ status: "deleting", userId: server.userId }
		);
		throw error;
	}
	if (neverProvisioned) {
		// Never provisioned: no DNS records exist, so the names are free now.
		const deleted = await store.update(
			serverId,
			{
				$push: {
					accountEvents: accountEvent("server.deleted", server.userId),
				},
				$set: {
					...RELEASED_NAMES,
					deletedAt: new Date(),
					desiredState: "deleted",
					status: "deleted",
					statusMessage: null,
				},
				$unset: { subdomain: "" },
			},
			{ status: "deleting" }
		);
		return deleted ?? claimed;
	}
	await queue.enqueue(serverId, "destroy", { maxAttempts: 5 });
	return claimed;
}

/**
 * The delete claim matched nothing: another delete got there first (the
 * deletion is running: idempotent), or the server changed owner since it
 * was loaded (409, nothing done).
 */
async function claimMissed(
	serverId: string,
	loaded: GameServerDoc
): Promise<GameServerDoc> {
	const current = await GameServer.findById(serverId).exec();
	if (
		current &&
		current.userId === loaded.userId &&
		(current.status === "deleting" || current.status === "deleted")
	) {
		return current;
	}
	log.warn("delete stopped: the server changed owner", { serverId });
	throw conflict(
		"This server changed owner while it was being deleted. Nothing was deleted.",
		"invalid_state"
	);
}

/** The extra servers (plan add-on) of `server` that are not deleted or deleting. */
const liveExtraServers = (server: GameServerDoc): Promise<GameServerDoc[]> =>
	server.planAddons
		? GameServer.find({
				extraServerOf: server._id.toString(),
				status: { $nin: ["deleted", "deleting"] },
			}).exec()
		: Promise.resolve([]);

/**
 * The plan add-ons of a deleted server end with it: their subscriptions
 * end (after the last invoice when changes wait for it) and its extra
 * servers (`extra`, already metered) are deleted too.
 */
async function endPlanAddons(
	deps: Pick<AppDeps, "billing" | "bus" | "queue" | "store">,
	server: GameServerDoc,
	extra: GameServerDoc[],
	meterOptions: Parameters<typeof meterBeforeDelete>[1]
): Promise<void> {
	const serverId = server._id.toString();
	const { polar } = deps.billing;
	await endAddonSubscription(polar, {
		owes: false,
		serverId,
		subscriptionId: server.planStorage?.subscriptionId,
	});
	const addons = server.planAddons;
	if (!addons) {
		return;
	}
	for (const addonId of PLAN_ADDON_IDS) {
		const { subscriptionId, waitingCents } = addonMoney(addonId, addons);
		await endAddonSubscription(polar, {
			owes: waitingCents > 0,
			serverId,
			subscriptionId,
		});
	}
	for (const doc of extra) {
		await requestServerDeletion(
			deps,
			doc,
			null,
			"Main server deleted",
			meterOptions
		);
	}
}
