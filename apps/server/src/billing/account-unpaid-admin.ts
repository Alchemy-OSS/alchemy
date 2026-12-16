import { UnpaidInvoice } from "@alchemy/db/models/unpaid-invoice.model";
import {
	type ClearUnpaidAccountInput,
	type ClearUnpaidAccountResponse,
	UNPAID_ACCOUNTS_MAX,
	UNPAID_INVOICES_MAX,
	type UnpaidAccountDto,
	type UnpaidAccountsResponse,
} from "@alchemy/shared/unpaid-accounts";

import { notFound } from "../lib/errors";
import { createLogger } from "../lib/logger";
import { logAccountActivity } from "../services/activity";
import { findUsers } from "../services/users";
import { mongoUnpaidInvoices } from "./account-unpaid";

/**
 * The operators' way out of the account "unpaid" flag (#17). When Polar
 * ends a subscription after its last payment attempt it voids the open
 * order: the customer cannot pay it any more and the subscription never
 * turns active again, so nothing else would clear the flag. Clearing it
 * moves no money and does not unlock suspended servers.
 */

const log = createLogger("billing.account-unpaid");

/** Every account with an open invoice, oldest first. */
export async function listUnpaidAccounts(): Promise<UnpaidAccountsResponse> {
	const rows = await UnpaidInvoice.find({ paidAt: null })
		.sort({ createdAt: 1 })
		.limit(UNPAID_INVOICES_MAX)
		.lean()
		.exec();
	const users = await findUsers(rows.map((row) => row.userId));
	const accounts = new Map<string, UnpaidAccountDto>();
	for (const row of rows) {
		const user = users.get(row.userId);
		const account = accounts.get(row.userId) ?? {
			email: user?.email || null,
			invoices: [],
			name: user?.name || null,
			userId: row.userId,
		};
		account.invoices.push({
			orderId: row.orderId,
			reason: row.reason,
			since: row.createdAt.toISOString(),
			subscriptionId: row.subscriptionId,
		});
		accounts.set(row.userId, account);
	}
	return { accounts: [...accounts.values()].slice(0, UNPAID_ACCOUNTS_MAX) };
}

/**
 * Closes the open invoices the operator saw, without a payment (404 when
 * none of them is open any more). An invoice that failed after the list was
 * read is left open, and the answer says the account still owes. Who did it
 * and why stay on the rows, and go into the operator's own audit log, not
 * the customer's.
 */
export async function clearUnpaidAccount(
	input: ClearUnpaidAccountInput & { operatorId: string; userId: string }
): Promise<ClearUnpaidAccountResponse> {
	const { invoices, operatorId, reason, userId } = input;
	const paidAt = new Date();
	const closed = await Promise.all(
		invoices.map((seen) =>
			UnpaidInvoice.findOneAndUpdate(
				{
					createdAt: new Date(seen.since),
					orderId: seen.orderId,
					paidAt: null,
					subscriptionId: seen.subscriptionId,
					userId,
				},
				{ $set: { clearedBy: operatorId, clearedReason: reason, paidAt } },
				{ returnDocument: "after" }
			)
				.lean()
				.exec()
		)
	);
	const rows = closed.filter((row) => row !== null);
	const cleared = rows.length;
	if (cleared === 0) {
		throw notFound(
			"This invoice was paid or cleared, or it failed again since. Check the list again."
		);
	}
	const subscriptionIds = rows.map((row) => row.subscriptionId);
	log.info("account unpaid mark cleared by an operator", {
		cleared,
		operatorId,
		reason,
		subscriptionIds,
		userId,
	});
	await logAccountActivity({
		message: `Unpaid mark of account ${userId} cleared: ${reason}`,
		metadata: { accountId: userId, cleared, reason, subscriptionIds },
		type: "account.unpaid_cleared",
		userId: operatorId,
	});
	return { cleared, stillUnpaid: await mongoUnpaidInvoices.hasOpen(userId) };
}
