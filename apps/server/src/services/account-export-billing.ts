import { AccountAddon } from "@alchemy/db/models/account-addon.model";
import { AddonCredits } from "@alchemy/db/models/addon-credits.model";
import { CreditAutoTopUp } from "@alchemy/db/models/credit-auto-top-up.model";
import { PolarCustomerLink } from "@alchemy/db/models/polar-customer-link.model";
import { PrioritySupportAddon } from "@alchemy/db/models/priority-support-addon.model";
import { SftpCredential } from "@alchemy/db/models/sftp-credential.model";
import { UnpaidInvoice } from "@alchemy/db/models/unpaid-invoice.model";
import type {
	AccountExportAddon,
	AccountExportCredits,
	AccountExportSftp,
	AccountExportUnpaidInvoice,
} from "@alchemy/shared/account-export-billing";
import {
	millicreditsToCredits,
	WALLET_RECENT_CHARGES_KEPT,
} from "@alchemy/shared/credits";

import { latestCharges } from "../credits/wallet-store";
import { MongoWalletStore } from "../credits/wallet-store-mongo";

/** The billing and SFTP parts of the account export (`./account-export`). */

export function iso(date: Date | null | undefined): string | null {
	return date ? new Date(date).toISOString() : null;
}

/** The wallet as Alchemy keeps it, and the auto top-up settings. */
export async function exportCredits(
	userId: string
): Promise<AccountExportCredits | null> {
	const [wallet, topUp] = await Promise.all([
		new MongoWalletStore().get(userId),
		CreditAutoTopUp.findById(userId).lean().exec(),
	]);
	if (!(wallet || topUp)) {
		return null;
	}
	const balance = wallet?.balanceMc ?? null;
	return {
		autoTopUp: topUp
			? {
					consentAt: iso(topUp.consentAt),
					enabled: topUp.enabled,
					lastTopUpAt: iso(topUp.lastTopUpAt),
					monthlyCapCents: topUp.monthlyCapCents,
					packId: topUp.packId,
					pausedReason: topUp.pausedReason ?? null,
					thresholdCredits: topUp.thresholdCredits,
				}
			: null,
		balanceCredits: balance === null ? null : millicreditsToCredits(balance),
		balanceReadAt: iso(wallet?.refreshedAt),
		charges: wallet ? latestCharges(wallet, WALLET_RECENT_CHARGES_KEPT) : [],
	};
}

/**
 * The add-ons of the whole account, the ones paid with credits (server
 * add-ons too), and each period of one billed by usage. An add-on paid with
 * the plan is on its server, in `servers`.
 */
export async function exportAddons(
	userId: string
): Promise<AccountExportAddon[]> {
	const [account, credits, usage] = await Promise.all([
		PrioritySupportAddon.find({ userId }).lean().exec(),
		AddonCredits.find({ accountId: userId }).lean().exec(),
		AccountAddon.find({ accountId: userId })
			.sort({ startedAt: -1 })
			.lean()
			.exec(),
	]);
	return [
		...account.map((row) => ({
			addonId: row.addonId,
			endedAt: null,
			paidUntil: iso(row.paidUntil),
			payWith: row.payWith,
			quantity: 1,
			serverId: null,
			since: new Date(row.since).toISOString(),
			status: row.status,
		})),
		...credits.map((row) => ({
			addonId: row.addonId,
			endedAt: null,
			paidUntil: iso(row.nextChargeAt),
			payWith: "credits" as const,
			quantity: row.quantity,
			serverId: row.serverId ?? null,
			since: new Date(row.anchor).toISOString(),
			status: row.status,
		})),
		...usage.map((row) => ({
			addonId: row.addonId,
			endedAt: iso(row.endedAt),
			paidUntil: null,
			payWith: "usage" as const,
			quantity: row.units,
			serverId: null,
			since: new Date(row.startedAt).toISOString(),
			status: row.status,
		})),
	];
}

/** Usage invoices of the account that went unpaid, newest first. */
export async function exportUnpaidInvoices(
	userId: string
): Promise<AccountExportUnpaidInvoice[]> {
	const rows = await UnpaidInvoice.find({ userId })
		.sort({ createdAt: -1 })
		.lean()
		.exec();
	return rows.map((row) => ({
		createdAt: new Date(row.createdAt).toISOString(),
		orderId: row.orderId ?? null,
		paidAt: iso(row.paidAt),
		subscriptionId: row.subscriptionId,
	}));
}

/** The account's SFTP access, without its password hash. */
export async function exportSftp(
	userId: string
): Promise<AccountExportSftp | null> {
	const row = await SftpCredential.findOne({ userId })
		.select({ createdAt: 1, lastUsedAt: 1, sftpId: 1 })
		.lean()
		.exec();
	return row
		? {
				createdAt: new Date(row.createdAt).toISOString(),
				lastUsedAt: iso(row.lastUsedAt),
				sftpId: row.sftpId,
			}
		: null;
}

/** The Polar customer the account pays through when no server names one. */
export async function linkedCustomerId(userId: string): Promise<string | null> {
	const link = await PolarCustomerLink.findOne({ accountId: userId })
		.lean()
		.exec();
	return link?.customerId ?? null;
}
