import { isAdopted } from "@alchemy/db/adopted";
import {
	AccountDeletion,
	type AccountDeletionFields,
} from "@alchemy/db/models/account-deletion.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import {
	type AccountDeletionStatusDto,
	accountPurgeAt,
	deletionConfirmationMatches,
	type RequestAccountDeletionInput,
} from "@alchemy/shared/account-deletion";
import type { ServerStatus } from "@alchemy/shared/api";
import type { Types } from "mongoose";

import { ADOPTED_SERVER_CODE } from "../lib/adopted";
import { ApiHttpError, conflict } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import type { AppDeps } from "../types";
import { removeAccountAccess } from "./account-access";
import { purgeAccount } from "./account-purge";
import { requestServerDeletion } from "./server-delete";

// biome-ignore lint/performance/noBarrelFile: revokeAccountCredentials moved to `account-access.ts` (#224); its importers keep this path.
export { revokeAccountCredentials } from "./account-access";

const log = createLogger("account-deletion");

/** Owned servers in these states refuse a deletion request (409 `servers_busy`). */
export const DELETION_BUSY_STATUSES: readonly ServerStatus[] = [
	"provisioning",
	"waking",
	"hibernating",
	"deleting",
];

/** Due deletions purged per sweep. */
const PURGE_BATCH = 20;

export type AccountDeletionDeps = Pick<
	AppDeps,
	"apiKeys" | "billing" | "bus" | "queue" | "sftp" | "store"
>;

interface DeletingUser {
	email: string;
	id: string;
}

function noneStatus(): AccountDeletionStatusDto {
	return {
		pendingServerTeardowns: 0,
		purgeAt: null,
		requestedAt: null,
		state: "none",
	};
}

async function pendingTeardowns(userId: string): Promise<number> {
	return await GameServer.countDocuments({
		status: { $ne: "deleted" },
		userId,
	}).exec();
}

async function scheduledFor(
	userId: string
): Promise<(AccountDeletionFields & { _id: Types.ObjectId }) | null> {
	return await AccountDeletion.findOne({ status: "scheduled", userId })
		.lean<AccountDeletionFields & { _id: Types.ObjectId }>()
		.exec();
}

/** `GET /api/account/deletion` (and `AccountDto.deletion`). */
export async function accountDeletionStatus(
	userId: string
): Promise<AccountDeletionStatusDto> {
	const scheduled = await scheduledFor(userId);
	if (!scheduled) {
		return noneStatus();
	}
	return {
		pendingServerTeardowns: await pendingTeardowns(userId),
		purgeAt: scheduled.purgeAt.toISOString(),
		requestedAt: scheduled.requestedAt.toISOString(),
		state: "scheduled",
	};
}

/**
 * `POST /api/account/deletion` (v5 H7): tear down every owned server
 * (destroy jobs, Polar subscriptions revoked), remove the account's
 * memberships, invites, notification channels, API keys and SFTP
 * credential, revoke its other sessions and schedule the purge after
 * `ACCOUNT_DELETION_GRACE_DAYS`.
 *
 * Asked again while scheduled, it keeps the first dates and removes the
 * access again (#192): a first try that broke off after the date was set
 * must not leave a key or a session behind. 503 when a step of that failed.
 * What is left is the maintenance sweep's work: access through
 * `finishAccountCleanups` (#224), servers through `retryStuckTeardowns`.
 *
 * 409 `adopted_server` while the account owns an adopted server (#88):
 * Alchemy never deletes a machine it did not create, so an operator
 * detaches it first; nothing is scheduled or removed until then.
 */
export async function requestAccountDeletion(
	deps: AccountDeletionDeps,
	user: DeletingUser,
	input: RequestAccountDeletionInput,
	options: { keepSessionId?: string | null; now?: Date } = {}
): Promise<AccountDeletionStatusDto> {
	if (!deletionConfirmationMatches(input.confirmEmail, user.email)) {
		throw new ApiHttpError(
			400,
			"confirmation_mismatch",
			"Type the account's email address to confirm the deletion"
		);
	}
	const keepSessionId = options.keepSessionId ?? null;
	if (await removeAccessAgain(deps, user, keepSessionId)) {
		return await accountDeletionStatus(user.id);
	}
	const owned = await GameServer.find({
		status: { $ne: "deleted" },
		userId: user.id,
	}).exec();
	const busy = owned.filter((server) =>
		DELETION_BUSY_STATUSES.includes(server.status)
	);
	if (busy.length > 0) {
		throw new ApiHttpError(
			409,
			"servers_busy",
			"Wait until your servers finish their current infrastructure job, then retry",
			{ serverIds: busy.map((server) => server._id.toString()) }
		);
	}
	const adopted = owned.filter((server) => isAdopted(server));
	if (adopted.length > 0) {
		throw new ApiHttpError(
			409,
			ADOPTED_SERVER_CODE,
			"Your account owns adopted servers, which Alchemy cannot delete. Ask an Alchemy operator to detach them, then retry",
			{ serverIds: adopted.map((server) => server._id.toString()) }
		);
	}
	const now = options.now ?? new Date();
	const cleanup = { askedAt: new Date(), keepSessionId };
	let deletionId: Types.ObjectId;
	try {
		const deletion = await AccountDeletion.create({
			email: user.email.trim().toLowerCase(),
			// Set from the start: a server that stops halfway leaves it behind.
			pendingCleanup: cleanup,
			purgeAt: accountPurgeAt(now),
			reason: input.reason?.trim() || null,
			requestedAt: now,
			status: "scheduled",
			userId: user.id,
		});
		deletionId = deletion._id;
	} catch (error) {
		// A concurrent request won the unique "scheduled" slot.
		if ((error as { code?: number }).code !== 11_000) {
			throw error;
		}
		await removeAccessAgain(deps, user, keepSessionId);
		return await accountDeletionStatus(user.id);
	}
	for (const server of owned) {
		await teardownServer(deps, server, user.id);
	}
	await removeAccountAccess(
		deps,
		{ _id: deletionId, email: user.email, userId: user.id },
		cleanup
	);
	log.info("account deletion scheduled", {
		servers: owned.length,
		userId: user.id,
	});
	return await accountDeletionStatus(user.id);
}

async function teardownServer(
	deps: AccountPurgeDeps,
	server: GameServerDoc,
	userId: string
): Promise<void> {
	try {
		await requestServerDeletion(
			deps,
			server,
			userId,
			"Server deleted with its owner's account"
		);
	} catch (error) {
		// The purge waits for the teardown; `retryStuckTeardowns` retries it
		// on the next maintenance tick.
		log.error("server teardown for account deletion failed", {
			error: errorMessage(error),
			serverId: server._id.toString(),
		});
	}
}

/**
 * Remove the access again for a deletion that is already scheduled. The
 * first dates stay; the session that asks now is the one that stays.
 */
async function removeAccessAgain(
	deps: AccountDeletionDeps,
	user: DeletingUser,
	keepSessionId: string | null
): Promise<boolean> {
	const cleanup = { askedAt: new Date(), keepSessionId };
	const deletion = await AccountDeletion.findOneAndUpdate(
		{ status: "scheduled", userId: user.id },
		{ $set: { pendingCleanup: cleanup } }
	)
		.select({ _id: 1 })
		.lean()
		.exec();
	if (!deletion) {
		return false;
	}
	await removeAccountAccess(
		deps,
		{ _id: deletion._id, email: user.email, userId: user.id },
		cleanup
	);
	return true;
}

/** `DELETE /api/account/deletion`: cancel within the grace period. */
export async function cancelAccountDeletion(
	userId: string,
	now = new Date()
): Promise<AccountDeletionStatusDto> {
	const result = await AccountDeletion.updateOne(
		{ purgeAt: { $gt: now }, status: "scheduled", userId },
		{ $set: { canceledAt: now, pendingCleanup: null, status: "canceled" } }
	).exec();
	if (result.modifiedCount === 0 && (await scheduledFor(userId))) {
		throw conflict(
			"The grace period is over; the account is being purged",
			"invalid_state"
		);
	}
	return noneStatus();
}

/** A failed destroy is retried at most this often (per server). */
export const TEARDOWN_RETRY_MS = 60 * 60_000;
/** Statuses with an infrastructure job in flight: left alone by the retry. */
const TEARDOWN_IN_FLIGHT: readonly ServerStatus[] = [
	"provisioning",
	"waking",
	"hibernating",
];

export type AccountPurgeDeps = Pick<
	AppDeps,
	"billing" | "bus" | "queue" | "store"
>;

/**
 * Re-run the teardown of a scheduled deletion's servers that are stuck:
 * a first teardown that threw (the server was never marked for deletion)
 * is retried at once; a server whose destroy failed for good ("error", or
 * "deleting" without a destroy job) at most every `TEARDOWN_RETRY_MS`.
 * An adopted server is never retried (#88): its deletion is always
 * refused, so it waits for an operator to detach it, and the purge waits
 * with it (logged once as overdue). Returns the number of servers retried.
 */
export async function retryStuckTeardowns(
	deps: AccountPurgeDeps,
	userId: string,
	now = new Date()
): Promise<number> {
	const servers = await GameServer.find({
		adopted: null,
		status: { $nin: ["deleted", ...TEARDOWN_IN_FLIGHT] },
		userId,
	}).exec();
	let retried = 0;
	for (const server of servers) {
		const serverId = server._id.toString();
		if (await deps.queue.hasPendingJob(serverId)) {
			continue;
		}
		const neverMarked = server.desiredState !== "deleted";
		const { updatedAt } = server as { updatedAt?: Date };
		const recent =
			updatedAt instanceof Date &&
			now.getTime() - updatedAt.getTime() < TEARDOWN_RETRY_MS;
		if (!neverMarked && recent) {
			continue;
		}
		retried += 1;
		if (server.status === "deleting") {
			// requestServerDeletion is a no-op while "deleting": re-queue the
			// destroy whose job is gone (exhausted, canceled).
			await deps.store.update(serverId, {
				$set: { statusMessage: "Deletion retried" },
			});
			await deps.queue.enqueue(serverId, "destroy", { maxAttempts: 5 });
			continue;
		}
		await teardownServer(deps, server, userId);
	}
	return retried;
}

/**
 * Purge the account data of deletions whose grace period ended and whose
 * servers are all torn down (a server still deleting postpones the purge
 * to the next sweep). Stuck teardowns of every scheduled deletion are
 * retried first. Returns the number of accounts purged.
 */
export async function purgeDueAccountDeletions(
	deps: AccountPurgeDeps & Pick<AppDeps, "config">,
	now = new Date()
): Promise<number> {
	const scheduled = await AccountDeletion.find({ status: "scheduled" })
		.select({ userId: 1 })
		.lean()
		.exec();
	for (const deletion of scheduled) {
		await retryStuckTeardowns(deps, deletion.userId, now).catch((error) =>
			log.error("retrying account teardowns failed", {
				error: errorMessage(error),
				userId: deletion.userId,
			})
		);
	}
	const due = await AccountDeletion.find({
		purgeAt: { $lte: now },
		status: "scheduled",
	})
		.limit(PURGE_BATCH)
		.lean<(AccountDeletionFields & { _id: Types.ObjectId })[]>()
		.exec();
	let purged = 0;
	for (const deletion of due) {
		if ((await pendingTeardowns(deletion.userId)) > 0) {
			if (!deletion.teardownStalledAt) {
				// Once per deletion: an operator has to look at it.
				log.error("account purge is overdue: server teardowns pending", {
					purgeAt: deletion.purgeAt.toISOString(),
					userId: deletion.userId,
				});
				await AccountDeletion.updateOne(
					{ _id: deletion._id },
					{ $set: { teardownStalledAt: now } }
				).exec();
			}
			continue;
		}
		try {
			await purgeAccount(
				deps.billing.polar,
				deletion.userId,
				deletion.email,
				deps.config.polarProducts
			);
			// The erasure record keeps no link to the user (shared contract).
			await AccountDeletion.updateOne(
				{ _id: deletion._id },
				{
					$set: {
						email: null,
						pendingCleanup: null,
						purgedAt: now,
						status: "purged",
						userId: PURGED_USER_ID,
					},
				}
			).exec();
			purged += 1;
		} catch (error) {
			log.error("account purge failed", {
				error: errorMessage(error),
				userId: deletion.userId,
			});
		}
	}
	return purged;
}

/** `AccountDeletion.userId` of a purged account (like `TrialClaim`). */
export const PURGED_USER_ID = "deleted";
