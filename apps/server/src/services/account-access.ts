import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import {
	AccountDeletion,
	type AccountDeletionCleanup,
	type AccountDeletionFields,
} from "@alchemy/db/models/account-deletion.model";
import { ClientError } from "@alchemy/db/models/client-error.model";
import { CreditAutoTopUp } from "@alchemy/db/models/credit-auto-top-up.model";
import { NotificationChannel } from "@alchemy/db/models/notification-channel.model";
import { ServerInvite } from "@alchemy/db/models/server-invite.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import mongoose, { type Types } from "mongoose";

import { ApiHttpError, serviceUnavailable } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import type { AppDeps } from "../types";
import { logActivity } from "./activity";

/** Taking away what lets an account act, for its deletion or a new password. */

const log = createLogger("account-deletion");

/** When to ask again after a clean-up that did not finish. */
const CLEANUP_RETRY_SECONDS = 5;

export type AccountAccessDeps = Pick<AppDeps, "apiKeys" | "bus" | "sftp">;

/** A scheduled deletion whose account loses its access. */
export interface DeletionInProgress {
	_id: Types.ObjectId;
	email: string | null;
	userId: string;
}

/**
 * Delete the credentials that work without a session: the SFTP password
 * (open SFTP sessions are closed) and every API key (with its WebSocket
 * tickets; sockets opened with a key close). Used when the account is
 * deleted and when its password was replaced through a reset link, which
 * signs every session out but would otherwise leave these working.
 * `goOn` is asked before each one; false leaves the rest alone.
 * Never throws; `complete` is false when a step failed (logged).
 */
export async function revokeAccountCredentials(
	deps: AccountAccessDeps,
	userId: string,
	goOn: () => Promise<boolean> = () => Promise.resolve(true)
): Promise<{ apiKeys: number; complete: boolean }> {
	let complete = true;
	const failed = (step: string) => (error: unknown) => {
		complete = false;
		log.warn("credential revocation step failed", {
			error: errorMessage(error),
			step,
			userId,
		});
	};
	if (await goOn()) {
		await deps.sftp.remove(userId).catch(failed("sftp"));
	}
	const keys = await deps.apiKeys.list(userId).catch((error: unknown) => {
		failed("api_keys.list")(error);
		return [];
	});
	let removed = 0;
	for (const key of keys) {
		if (!(await goOn())) {
			break;
		}
		try {
			await deps.apiKeys.remove(userId, key.id);
			removed += 1;
		} catch (error) {
			// Not found: a request at the same time removed it, which is fine.
			if (!(error instanceof ApiHttpError && error.status === 404)) {
				failed("api_keys.remove")(error);
			}
		}
		deps.bus.publishKeyChange(key.id);
	}
	return { apiKeys: removed, complete };
}

/**
 * Everything that lets the account act, apart from signing in. Every step
 * can run again, and one that fails does not stop the others. Throws 503
 * when a step failed; `pendingCleanup` then stays on the deletion and the
 * maintenance sweep goes on with it (#224).
 *
 * Whether the deletion is still scheduled is asked before every step: a
 * person who cancels it keeps all that is not removed yet.
 */
export async function removeAccountAccess(
	deps: AccountAccessDeps,
	deletion: DeletionInProgress,
	cleanup: AccountDeletionCleanup
): Promise<void> {
	const { email, userId } = deletion;
	const failed: string[] = [];
	let canceled = false;
	const fail = (name: string, error: unknown) => {
		failed.push(name);
		log.warn("account clean-up step failed", {
			error: errorMessage(error),
			step: name,
			userId,
		});
	};
	const goOn = async (): Promise<boolean> => {
		try {
			const scheduled = await isScheduled(deletion._id);
			canceled ||= !scheduled;
			return scheduled;
		} catch (error) {
			fail("status", error);
			return false;
		}
	};
	const step = async (name: string, run: () => Promise<unknown>) => {
		if (await goOn()) {
			try {
				await run();
			} catch (error) {
				fail(name, error);
			}
		}
	};
	await step("memberships", () => removeMemberships(deps, userId, email));
	await Promise.all([
		step("client_errors", () => ClientError.deleteMany({ userId }).exec()),
		// Ends the consent to charge the saved payment method.
		step("auto_top_up", () =>
			CreditAutoTopUp.deleteOne({ _id: userId }).exec()
		),
		step("invites", () =>
			ServerInvite.deleteMany({
				$or: [
					{ invitedBy: userId },
					...(email ? [{ email: email.toLowerCase() }] : []),
				],
				status: "pending",
			}).exec()
		),
		step("notification_channels", () =>
			NotificationChannel.deleteMany({
				$or: [{ createdBy: userId }, { ownerId: userId }],
			}).exec()
		),
	]);
	const credentials = await revokeAccountCredentials(deps, userId, goOn);
	await step("sessions", () => removeSessions(userId, cleanup));
	if (canceled) {
		return;
	}
	if (failed.length > 0 || !credentials.complete) {
		throw serviceUnavailable(
			"Your account is scheduled for deletion. Some of its access could not be removed yet; Alchemy tries again every few minutes until it is gone",
			"unavailable",
			{ retryAfterSeconds: CLEANUP_RETRY_SECONDS }
		);
	}
	// Not when the person asked again meanwhile: that try answers for itself.
	await AccountDeletion.updateOne(
		{ _id: deletion._id, "pendingCleanup.askedAt": cleanup.askedAt },
		{ $set: { pendingCleanup: null } }
	).exec();
}

async function isScheduled(deletionId: Types.ObjectId): Promise<boolean> {
	const found = await AccountDeletion.exists({
		_id: deletionId,
		status: "scheduled",
	}).exec();
	return found !== null;
}

/**
 * Maintenance: go on with the removals that did not finish, because a step
 * failed or the server stopped halfway. A canceled deletion is not among
 * them. Returns the number of accounts that need no other try.
 */
export async function finishAccountCleanups(
	deps: AccountAccessDeps
): Promise<number> {
	const unfinished = await AccountDeletion.find({
		pendingCleanup: { $ne: null },
		status: "scheduled",
	})
		.select({ email: 1, pendingCleanup: 1, userId: 1 })
		.lean<(AccountDeletionFields & { _id: Types.ObjectId })[]>()
		.exec();
	let finished = 0;
	for (const deletion of unfinished) {
		if (!deletion.pendingCleanup) {
			continue;
		}
		try {
			await removeAccountAccess(deps, deletion, deletion.pendingCleanup);
			finished += 1;
		} catch (error) {
			log.warn("account clean-up is still not finished", {
				error: errorMessage(error),
				userId: deletion.userId,
			});
		}
	}
	return finished;
}

/**
 * Leave every shared server. Each one gets the same Activity entry as a
 * member who leaves (#288); a try that runs again finds no membership left
 * and writes none.
 */
async function removeMemberships(
	deps: Pick<AppDeps, "bus">,
	userId: string,
	email: string | null
): Promise<void> {
	const memberships = await ServerMember.find({ userId })
		.select({ serverId: 1 })
		.lean()
		.exec();
	for (const { _id, serverId: id } of memberships) {
		const { deletedCount } = await ServerMember.deleteOne({ _id }).exec();
		const serverId = id.toString();
		deps.bus.publishAccess(serverId, userId, null);
		if (deletedCount > 0) {
			await logActivity({
				message: `${email ?? "A member"} left the server`,
				metadata: {
					actorRole: "member",
					memberUserId: userId,
					reason: "account_deleted",
				},
				serverId,
				type: "members.left",
				userId,
			});
		}
	}
}

/**
 * Sign the account out everywhere but in the session that asked. A sign-in
 * after that stays too: it is how the person cancels the deletion.
 */
async function removeSessions(
	userId: string,
	{ askedAt, keepSessionId }: AccountDeletionCleanup
): Promise<void> {
	if (!isObjectIdString(userId)) {
		return;
	}
	await mongoose.connection.collection("session").deleteMany({
		createdAt: { $not: { $gt: askedAt } },
		userId: toObjectId(userId),
		...(keepSessionId && isObjectIdString(keepSessionId)
			? { _id: { $ne: toObjectId(keepSessionId) } }
			: {}),
	});
}
