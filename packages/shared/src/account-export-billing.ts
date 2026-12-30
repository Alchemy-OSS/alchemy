import { z } from "zod";

import { WalletChargeDtoSchema } from "./credits";

// The billing and SFTP parts of the account export (`AccountExportDtoSchema`).

/** The credit wallet: Alchemy's copy of the balance and the latest charges. */
export const AccountExportCreditsSchema = z.object({
	/** Auto top-up settings, once saved. */
	autoTopUp: z
		.object({
			/** When the customer agreed that their saved payment method is charged. */
			consentAt: z.string().nullable(),
			enabled: z.boolean(),
			lastTopUpAt: z.string().nullable(),
			monthlyCapCents: z.number(),
			packId: z.string(),
			pausedReason: z.string().nullable(),
			thresholdCredits: z.number(),
		})
		.nullable(),
	/** Null when Polar's balance was never read. */
	balanceCredits: z.number().nullable(),
	/** When the balance was last read from Polar. */
	balanceReadAt: z.string().nullable(),
	/** The latest charges, newest first (Polar holds the full history). */
	charges: z.array(WalletChargeDtoSchema),
});
export type AccountExportCredits = z.infer<typeof AccountExportCreditsSchema>;

/** An add-on of the whole account, or one paid with credits; past ones too. */
export const AccountExportAddonSchema = z.object({
	addonId: z.string(),
	/** When a usage-billed one was switched off; null while it is on. */
	endedAt: z.string().nullable(),
	/** The end of the period paid with credits; null for the others. */
	paidUntil: z.string().nullable(),
	payWith: z.enum(["credits", "plan", "usage"]),
	quantity: z.number(),
	/** Null for an add-on of the whole account. */
	serverId: z.string().nullable(),
	since: z.string(),
	status: z.string(),
});
export type AccountExportAddon = z.infer<typeof AccountExportAddonSchema>;

/** A usage invoice that went unpaid. */
export const AccountExportUnpaidInvoiceSchema = z.object({
	createdAt: z.string(),
	/** Polar's order; null = the open renewal order of the subscription. */
	orderId: z.string().nullable(),
	/** When it was paid or cleared; null while it is open. */
	paidAt: z.string().nullable(),
	subscriptionId: z.string(),
});
export type AccountExportUnpaidInvoice = z.infer<
	typeof AccountExportUnpaidInvoiceSchema
>;

/** What the account pays for. */
export const AccountExportBillingSchema = z.object({
	/** Account add-ons and credit-paid add-ons; absent on an older API. */
	addons: z.array(AccountExportAddonSchema).optional(),
	/** The credit wallet; null when there is none, absent on an older API. */
	credits: AccountExportCreditsSchema.nullable().optional(),
	/** Polar customer id, when one exists. */
	customerId: z.string().nullable(),
	subscriptions: z.array(
		z.object({
			currentPeriodEnd: z.string().nullable(),
			id: z.string(),
			serverId: z.string().nullable(),
			status: z.string(),
		})
	),
	/** Usage invoices that went unpaid; absent on an older API. */
	unpaidInvoices: z.array(AccountExportUnpaidInvoiceSchema).optional(),
});

/** SFTP access; the password is never in the export. */
export const AccountExportSftpSchema = z.object({
	createdAt: z.string(),
	lastUsedAt: z.string().nullable(),
	/** Part of every SFTP username of the account. */
	sftpId: z.string(),
});
export type AccountExportSftp = z.infer<typeof AccountExportSftpSchema>;
