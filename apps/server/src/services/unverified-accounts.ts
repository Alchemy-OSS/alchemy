import type { PolarClient } from "@alchemy/auth/lib/payments";
import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import { AccountAddon } from "@alchemy/db/models/account-addon.model";
import { AccountDeletion } from "@alchemy/db/models/account-deletion.model";
import { AddonCredits } from "@alchemy/db/models/addon-credits.model";
import { CreditWallet } from "@alchemy/db/models/credit-wallet.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { PolarCustomerLink } from "@alchemy/db/models/polar-customer-link.model";
import { PrioritySupportAddon } from "@alchemy/db/models/priority-support-addon.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { TrialAccount } from "@alchemy/db/models/trial-account.model";
import { UsageRecord } from "@alchemy/db/models/usage-record.model";
import mongoose from "mongoose";

import {
	type CustomerAccount,
	createdForAccount,
	customerOfAccount,
	deleteCustomer,
	type PolarCustomer,
} from "../billing/polar-own-customer";
import { createVerificationSender, type EmailTransport } from "../lib/email";
import { createLogger, errorMessage } from "../lib/logger";

/**
 * Accounts whose email address was never verified are deleted after
 * {@link UNVERIFIED_ACCOUNT_TTL_MS}. Only empty ones go: an account that
 * owns or belongs to a server, holds an add-on, credits, a trial, usage,
 * a linked or billed Polar customer, a pending deletion or a live session
 * is left alone. The address can then sign up again.
 */

const log = createLogger("unverified-accounts");

/** Unverified accounts older than this (and untouched since) are deleted. */
export const UNVERIFIED_ACCOUNT_TTL_MS = 48 * 60 * 60_000;
/** Accounts looked at per run. */
const BATCH = 100;

export type UnverifiedCleanupPolar = Pick<
	PolarClient,
	"customers" | "orders" | "subscriptions"
>;

interface StaleUser {
	_id: mongoose.Types.ObjectId;
	createdAt: Date;
	email?: string;
}

/** Whether anything local ties `userId` to servers, money or a session. */
async function holdsAnything(userId: string, now: Date): Promise<boolean> {
	const objectId = toObjectId(userId);
	const checks = await Promise.all([
		GameServer.exists({ userId }),
		ServerMember.exists({ userId }),
		AccountAddon.exists({ accountId: userId }),
		AddonCredits.exists({ accountId: userId }),
		PrioritySupportAddon.exists({ userId }),
		TrialAccount.exists({ userId }),
		UsageRecord.exists({ userId }),
		CreditWallet.exists({ _id: userId }),
		PolarCustomerLink.exists({ accountId: userId }),
		AccountDeletion.exists({ userId }),
		mongoose.connection
			.collection("session")
			.findOne({ expiresAt: { $gt: now }, userId: objectId }),
	]);
	return checks.some(Boolean);
}

/**
 * The account's own Polar customer (never one shared with another product)
 * and whether it has an order or a subscription.
 */
async function ownCustomer(
	polar: UnverifiedCleanupPolar | null,
	account: CustomerAccount
): Promise<{ billed: boolean; customer: PolarCustomer | null }> {
	const customer = polar
		? await customerOfAccount(polar.customers, account)
		: null;
	if (!(polar && customer)) {
		return { billed: false, customer: null };
	}
	const [orders, subscriptions] = await Promise.all([
		polar.orders.list({ customerId: customer.id, limit: 1 }),
		polar.subscriptions.list({ customerId: customer.id, limit: 1 }),
	]);
	return {
		billed:
			orders.result.items.length > 0 || subscriptions.result.items.length > 0,
		customer,
	};
}

/** Deletes the empty Polar customer Alchemy made at sign-up. */
async function deleteOwnCustomer(
	polar: UnverifiedCleanupPolar | null,
	account: CustomerAccount,
	customer: PolarCustomer | null
): Promise<void> {
	if (!(polar && customer && createdForAccount(customer, account))) {
		return;
	}
	try {
		await deleteCustomer(polar.customers, customer.id);
	} catch (error) {
		log.error("polar customer of a deleted unverified account remains", {
			customerId: customer.id,
			error: errorMessage(error),
			userId: account.id,
		});
	}
}

/** Better Auth rows of the account, then the user itself (if still unverified). */
async function deleteUser(objectId: mongoose.Types.ObjectId): Promise<boolean> {
	const db = mongoose.connection;
	const userId = objectId.toString();
	const removed = await db
		.collection("user")
		.deleteOne({ _id: objectId, emailVerified: false });
	if (removed.deletedCount === 0) {
		return false;
	}
	await Promise.all([
		db.collection("session").deleteMany({ userId: objectId }),
		db.collection("account").deleteMany({ userId: objectId }),
		db.collection("passkey").deleteMany({ userId: objectId }),
		db.collection("twoFactor").deleteMany({ userId: objectId }),
		db.collection("apikey").deleteMany({ userId }),
		db.collection("apikey").deleteMany({ referenceId: userId }),
		db.collection("verification").deleteMany({ value: userId }),
	]);
	return true;
}

/**
 * Whether sign-in needs a verified address here (a verification sender
 * exists, as `createAuth` gets it). Without one, accounts are never
 * verified and must not be cleaned up.
 */
export function verificationRequired(
	email: EmailTransport | null,
	nodeEnv: "development" | "production" | "test"
): boolean {
	return createVerificationSender(email, nodeEnv) !== null;
}

/**
 * Delete unverified accounts created (and last updated) before the cutoff
 * that hold nothing. Run only where sign-in needs a verified address.
 * Returns the number deleted; a failure skips that account until the next
 * run.
 */
export async function deleteStaleUnverifiedAccounts(
	deps: { polar: UnverifiedCleanupPolar | null },
	now = new Date()
): Promise<number> {
	const cutoff = new Date(now.getTime() - UNVERIFIED_ACCOUNT_TTL_MS);
	const stale = await mongoose.connection
		.collection<StaleUser>("user")
		.find(
			{
				// A repeat sign-up updates the account: it gets the full time again.
				$or: [
					{ updatedAt: { $lt: cutoff } },
					{ updatedAt: { $exists: false } },
				],
				createdAt: { $lt: cutoff },
				emailVerified: false,
			},
			{
				limit: BATCH,
				projection: { _id: 1, createdAt: 1, email: 1 },
				sort: { createdAt: 1 },
			}
		)
		.toArray();
	let deleted = 0;
	for (const { _id, createdAt, email } of stale) {
		const userId = _id.toString();
		const account = { createdAt, email: email ?? null, id: userId };
		if (!isObjectIdString(userId)) {
			continue;
		}
		try {
			if (await holdsAnything(userId, now)) {
				continue;
			}
			const { billed, customer } = await ownCustomer(deps.polar, account);
			if (billed || !(await deleteUser(_id))) {
				continue;
			}
			deleted += 1;
			log.info("unverified account deleted", { userId });
			await deleteOwnCustomer(deps.polar, account, customer);
		} catch (error) {
			log.warn("unverified account cleanup skipped", {
				error: errorMessage(error),
				userId,
			});
		}
	}
	return deleted;
}
