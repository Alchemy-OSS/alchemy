import type { PolarClient } from "@alchemy/auth/lib/payments";
import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import { AccountAddon } from "@alchemy/db/models/account-addon.model";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { AddonCredits } from "@alchemy/db/models/addon-credits.model";
import { CrashIncident } from "@alchemy/db/models/crash-incident.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { PolarCustomerLink } from "@alchemy/db/models/polar-customer-link.model";
import { PrioritySupportAddon } from "@alchemy/db/models/priority-support-addon.model";
import { ServerInvite } from "@alchemy/db/models/server-invite.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { SftpCredential } from "@alchemy/db/models/sftp-credential.model";
import {
	StaffCodes,
	StaffProof,
} from "@alchemy/db/models/staff-sign-in.model";
import { TrialAccount } from "@alchemy/db/models/trial-account.model";
import { TrialClaim } from "@alchemy/db/models/trial-claim.model";
import { UsageMinimum } from "@alchemy/db/models/usage-minimum.model";
import { UsageRecord } from "@alchemy/db/models/usage-record.model";
import { WaitlistEntry } from "@alchemy/db/models/waitlist-entry.model";
import { DELETED_USER_NAME } from "@alchemy/shared/account-deletion";
import mongoose from "mongoose";

import { createLogger } from "../lib/logger";

/**
 * The last step of an account deletion (`./account-deletion`): the Polar
 * customer, the user's own records and sessions go; activity on shared
 * servers stays, anonymized.
 */

const log = createLogger("account-deletion");

const SFTP_LOGIN_MESSAGE = "SFTP login";
const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;

function escapeRegExp(text: string): string {
	return text.replace(REGEX_SPECIAL, "\\$&");
}

function polarStatus(error: unknown): number | null {
	const status = (error as { statusCode?: unknown } | null)?.statusCode;
	return typeof status === "number" ? status : null;
}

const HTTP_NOT_FOUND = 404;

/**
 * Delete (and anonymize) the user's Polar customer: Polar cancels its
 * subscriptions and revokes its benefits, covering any revoke that failed
 * during the teardown. 404 = already gone; any other failure aborts the
 * purge before local data is touched, so the next sweep retries it.
 * A customer shared with another A Major product (#53) is found by its
 * external id, which is the other product's, so it is never deleted here:
 * only the account's link to it goes (`purgeAccount`).
 */
async function deletePolarCustomer(
	polar: PolarClient | null,
	userId: string
): Promise<void> {
	if (!polar) {
		return;
	}
	try {
		await polar.customers.deleteExternal({
			anonymize: true,
			externalId: userId,
		});
	} catch (error) {
		if (polarStatus(error) !== HTTP_NOT_FOUND) {
			throw error;
		}
	}
}

/**
 * Remove the user's email and SFTP addresses from activity entries:
 * their own SFTP logins lose the address, and entries on other owners'
 * servers that name the email ("Invited bob@x.com") get the placeholder.
 */
async function redactActivity(
	userId: string,
	email: string | null
): Promise<void> {
	await ActivityLog.updateMany(
		{ type: "sftp.login", userId },
		{
			$set: { message: SFTP_LOGIN_MESSAGE },
			// #71: newer entries keep the address in `ip`.
			$unset: { ip: "", "metadata.remoteIp": "", userAgent: "" },
		}
	).exec();
	await ActivityLog.updateMany(
		{ "metadata.memberUserId": userId },
		{ $unset: { "metadata.memberUserId": "" } }
	).exec();
	if (!email) {
		return;
	}
	const pattern = new RegExp(escapeRegExp(email), "gi");
	const named = await ActivityLog.find({
		message: { $options: "i", $regex: escapeRegExp(email) },
	})
		.select({ message: 1 })
		.lean()
		.exec();
	if (named.length === 0) {
		return;
	}
	await ActivityLog.bulkWrite(
		named.map((entry) => ({
			updateOne: {
				filter: { _id: entry._id },
				update: {
					$set: {
						message: entry.message.replace(pattern, DELETED_USER_NAME),
					},
				},
			},
		}))
	);
}

/**
 * Delete the user and its personal data; activity entries are kept for
 * the other members of shared servers but anonymized (`userId: null`,
 * actor {@link DELETED_USER_NAME}, no email or SFTP address).
 */
export async function purgeAccount(
	polar: PolarClient | null,
	userId: string,
	email: string | null
): Promise<void> {
	await deletePolarCustomer(polar, userId);
	const db = mongoose.connection;
	const servers = await GameServer.find({ userId })
		.select({ _id: 1 })
		.lean()
		.exec();
	const serverIds = servers.map((server) => server._id);
	await redactActivity(userId, email);
	await ActivityLog.updateMany(
		{ userId },
		{
			$set: {
				actorType: "system",
				keyId: null,
				"metadata.actorName": DELETED_USER_NAME,
				userId: null,
			},
		}
	).exec();
	await Promise.all([
		ActivityLog.deleteMany({ serverId: { $in: serverIds } }).exec(),
		// v7 P1: crash incidents go with the server (not exported: server data).
		CrashIncident.deleteMany({ serverId: { $in: serverIds } }).exec(),
		GameServer.deleteMany({ status: "deleted", userId }).exec(),
		TrialAccount.deleteMany({ userId }).exec(),
		// The canonical email stays (one trial per inbox), unlinked from the user.
		TrialClaim.updateMany({ userId }, { $set: { userId: "deleted" } }).exec(),
		UsageRecord.deleteMany({ userId }).exec(),
		UsageMinimum.deleteMany({ userId }).exec(),
		AccountAddon.deleteMany({ accountId: userId }).exec(),
		PrioritySupportAddon.deleteMany({ userId }).exec(),
		AddonCredits.deleteMany({ accountId: userId }).exec(),
		PolarCustomerLink.deleteMany({ accountId: userId }).exec(),
		SftpCredential.deleteMany({ userId }).exec(),
		ServerMember.deleteMany({ userId }).exec(),
		// Every invite naming the user, whatever its status.
		ServerInvite.deleteMany({
			$or: [{ acceptedBy: userId }, ...(email ? [{ email }] : [])],
		}).exec(),
		...(email
			? [
					WaitlistEntry.deleteMany({ email }).exec(),
					// Better Auth verification tokens (identifier = email or contains it).
					db.collection("verification").deleteMany({
						$or: [
							{ identifier: email },
							{ identifier: { $options: "i", $regex: escapeRegExp(email) } },
							{ value: userId },
						],
					}),
				]
			: []),
	]);
	if (isObjectIdString(userId)) {
		const id = toObjectId(userId);
		await Promise.all([
			db.collection("session").deleteMany({ userId: id }),
			db.collection("account").deleteMany({ userId: id }),
			db.collection("passkey").deleteMany({ userId: id }),
			db.collection("twoFactor").deleteMany({ userId: id }),
			StaffCodes.deleteOne({ _id: userId }).exec(),
			StaffProof.deleteMany({ userId }).exec(),
			db.collection("apikey").deleteMany({ userId }),
			db.collection("apikey").deleteMany({ referenceId: userId }),
			db.collection("user").deleteOne({ _id: id }),
		]);
	}
	log.info("account purged", { servers: serverIds.length, userId });
}
