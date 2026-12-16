import { z } from "zod";

/**
 * Accounts that owe an invoice, for operators (#17):
 *
 *   GET  /api/admin/unpaid-accounts                 -> UnpaidAccountsResponse
 *   POST /api/admin/unpaid-accounts/{userId}/clear  ClearUnpaidAccountInput
 *
 * An account that owes can add nothing that costs money until it pays. An
 * invoice the payment provider gave up on can no longer be paid, so an
 * operator can clear the mark with a reason. Operator sessions only: no
 * API key and not the platform token.
 */

/** Most accounts one answer lists (oldest open invoice first). */
export const UNPAID_ACCOUNTS_MAX = 200;
/** Most open invoices the list reads, and one clear can name. */
export const UNPAID_INVOICES_MAX = 1000;
export const CLEAR_UNPAID_REASON_MAX = 500;

const UnpaidInvoiceDtoSchema = z.object({
	/** The unpaid order; null = the renewal of the subscription. */
	orderId: z.string().nullable(),
	/** What the payment provider reported when the payment failed. */
	reason: z.string(),
	since: z.string(),
	subscriptionId: z.string(),
});

const UnpaidAccountDtoSchema = z.object({
	/** Null when the account no longer exists. */
	email: z.string().nullable(),
	invoices: z.array(UnpaidInvoiceDtoSchema),
	name: z.string().nullable(),
	userId: z.string(),
});
export type UnpaidAccountDto = z.infer<typeof UnpaidAccountDtoSchema>;

export const UnpaidAccountsResponseSchema = z.object({
	accounts: z.array(UnpaidAccountDtoSchema),
});
export type UnpaidAccountsResponse = z.infer<
	typeof UnpaidAccountsResponseSchema
>;

export const ClearUnpaidAccountInputSchema = z.object({
	/**
	 * The invoices to clear, as the list showed them: one that failed (again)
	 * after the list was read stays open.
	 */
	invoices: z
		.array(
			z.object({
				orderId: z.string().nullable(),
				since: z.iso.datetime(),
				subscriptionId: z.string().min(1),
			})
		)
		.min(1)
		.max(UNPAID_INVOICES_MAX),
	/** Why the mark is cleared, for the audit log. */
	reason: z.string().trim().min(1).max(CLEAR_UNPAID_REASON_MAX),
});
export type ClearUnpaidAccountInput = z.infer<
	typeof ClearUnpaidAccountInputSchema
>;

export const ClearUnpaidAccountResponseSchema = z.object({
	/** How many open invoices were cleared. */
	cleared: z.number().int(),
	/** The account owes another invoice, so it stays marked. */
	stillUnpaid: z.boolean(),
});
export type ClearUnpaidAccountResponse = z.infer<
	typeof ClearUnpaidAccountResponseSchema
>;
