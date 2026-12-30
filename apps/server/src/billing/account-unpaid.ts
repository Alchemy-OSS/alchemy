import type { PolarClient } from "@alchemy/auth/lib/payments";
import { UnpaidInvoice } from "@alchemy/db/models/unpaid-invoice.model";
import type { BillingMode } from "@alchemy/shared/billing-mode";

import { paymentRequired } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import { endedAndPaid } from "./unpaid-ended";

/**
 * Security review (main d9902997, MEDIUM): an account with an unpaid
 * invoice could open a new subscription once its suspended servers were
 * deleted, because the suspension lives on the servers. The account now
 * carries its own "unpaid" flag: one open `UnpaidInvoice` row per unpaid
 * invoice, set when a payment fails (a server's plan subscription or the
 * account's usage subscription goes past due, or Polar voids a usage
 * order) and cleared only when that invoice is paid (the order is paid,
 * or Polar reports the past-due subscription active again, which it does
 * once all its open orders are paid, or ended with all of them paid), or
 * by an operator with a reason (`account-unpaid-admin.ts`): an invoice
 * Polar gave up on can no longer be paid. Joining a usage subscription, creating a paid server, every
 * checkout and every change that raises what the account pays are refused
 * while the account has an open row.
 */

const log = createLogger("billing.account-unpaid");

/** What the user reads when the account is refused (402 `payment_required`). */
export const UNPAID_ACCOUNT_MESSAGE =
	"Pay your open invoice first. Open Billing from the account menu to pay it, then try again. If it can no longer be paid there, contact support.";

/** Polar subscription statuses that mean its open orders are paid. */
export const RECOVERED_STATUSES = new Set(["active", "trialing"]);

/** One unpaid usage invoice of an account. */
export interface UnpaidInvoiceInput {
	/** The unpaid order; null = the past-due subscription's open renewal order. */
	orderId: string | null;
	reason: string;
	subscriptionId: string;
	userId: string;
}

/** Storage of the flag (Mongo in production, a fake in unit tests). */
export interface UnpaidInvoicePort {
	/** Whether the account has an invoice that is still open. */
	hasOpen: (userId: string) => Promise<boolean>;
	/** Whether the subscription has an open past-due row (`orderId` null). */
	hasOpenPastDue: (subscriptionId: string) => Promise<boolean>;
	/** Records (or reopens) an unpaid invoice. */
	open: (input: UnpaidInvoiceInput) => Promise<void>;
	/** Subscriptions of the account's open past-due rows (`orderId` null). */
	openPastDue: (userId: string) => Promise<string[]>;
	/** Marks the rows of a paid order paid; returns how many. */
	settleOrder: (orderId: string, now: Date) => Promise<number>;
	/** Marks the past-due row of a recovered subscription paid; returns how many. */
	settlePastDue: (subscriptionId: string, now: Date) => Promise<number>;
}

/** The production store: the `unpaid_invoices` collection. */
export const mongoUnpaidInvoices: UnpaidInvoicePort = {
	hasOpen: async (userId) =>
		Boolean(await UnpaidInvoice.exists({ paidAt: null, userId }).exec()),
	hasOpenPastDue: async (subscriptionId) =>
		Boolean(
			await UnpaidInvoice.exists({
				orderId: null,
				paidAt: null,
				subscriptionId,
			}).exec()
		),
	open: async (input) => {
		const { orderId, reason, subscriptionId, userId } = input;
		const now = new Date();
		// An operator's clear belongs to the earlier failure.
		const $unset = { clearedBy: 1, clearedReason: 1 } as const;
		// A closed row starts over with a new date: an operator who still
		// looks at the earlier failure must not clear this one.
		const reopened = await UnpaidInvoice.updateOne(
			{ orderId, paidAt: { $ne: null }, subscriptionId },
			{ $set: { createdAt: now, paidAt: null, reason, userId }, $unset }
		).exec();
		if (reopened.matchedCount > 0) {
			return;
		}
		await UnpaidInvoice.updateOne(
			{ orderId, subscriptionId },
			{
				$set: { paidAt: null, reason, userId },
				$setOnInsert: { createdAt: now },
				$unset,
			},
			{ upsert: true }
		).exec();
	},
	openPastDue: async (userId) => {
		const rows = await UnpaidInvoice.find({
			orderId: null,
			paidAt: null,
			userId,
		})
			.select({ subscriptionId: 1 })
			.lean()
			.exec();
		return rows.map(({ subscriptionId }) => subscriptionId);
	},
	settleOrder: async (orderId, now) => {
		const result = await UnpaidInvoice.updateMany(
			{ orderId, paidAt: null },
			{ $set: { paidAt: now } }
		).exec();
		return result.modifiedCount;
	},
	settlePastDue: async (subscriptionId, now) => {
		const result = await UnpaidInvoice.updateMany(
			{ orderId: null, paidAt: null, subscriptionId },
			{ $set: { paidAt: now } }
		).exec();
		return result.modifiedCount;
	},
};

/** What the flag reads and writes. */
export interface AccountUnpaidDeps {
	invoices: UnpaidInvoicePort;
	polar: PolarClient | null;
}

/** Join and checkout gate: 402 while the account has an open invoice. */
export async function assertAccountPaid(
	invoices: UnpaidInvoicePort,
	userId: string
): Promise<void> {
	if (await invoices.hasOpen(userId)) {
		throw paymentRequired(UNPAID_ACCOUNT_MESSAGE);
	}
}

/**
 * Checkout gate: like `assertAccountPaid`, but asks Polar once more about
 * past-due subscriptions first (#210), so a lost event never keeps an
 * account blocked that has paid. Without an answer the block stays.
 */
export async function assertAccountSettled(
	deps: AccountUnpaidDeps,
	userId: string
): Promise<void> {
	if (await deps.invoices.hasOpen(userId)) {
		await recheckOpenInvoices(deps, userId).catch((error: unknown) =>
			log.warn("open invoice recheck failed", {
				error: errorMessage(error),
				userId,
			})
		);
	}
	await assertAccountPaid(deps.invoices, userId);
}

/**
 * Gate of a change that raises what a server's owner pays (a larger plan,
 * more storage, an add-on switched on), whoever asks for it: 402 while the
 * owner's account has an open invoice. Changes that cost the same or less
 * do not ask. Without billing nothing is owed.
 */
export async function assertOwnerPaid(
	billing: { mode: BillingMode; unpaid: { invoices: UnpaidInvoicePort } },
	ownerId: { toString: () => string }
): Promise<void> {
	if (billing.mode !== "disabled") {
		await assertAccountPaid(billing.unpaid.invoices, ownerId.toString());
	}
}

/**
 * A subscription's payment failed (past due / unpaid): flag the account.
 * A late event of a subscription Polar already reports active again
 * (webhooks arrive out of order) does not. A failed lookup throws, so Polar
 * retries the webhook: after a late event no active event would clear it.
 */
export async function flagPastDueSubscription(
	deps: AccountUnpaidDeps,
	input: Omit<UnpaidInvoiceInput, "orderId">
): Promise<void> {
	const { polar } = deps;
	if (polar) {
		try {
			const live = await polar.subscriptions.get({ id: input.subscriptionId });
			if (RECOVERED_STATUSES.has(live.status)) {
				return;
			}
		} catch (error) {
			log.error("subscription lookup failed", {
				error: errorMessage(error),
				subscriptionId: input.subscriptionId,
			});
			throw error;
		}
	}
	await deps.invoices.open({ ...input, orderId: null });
	log.info("account flagged unpaid", {
		subscriptionId: input.subscriptionId,
		userId: input.userId,
	});
}

/**
 * A failed payment (past due / unpaid) of a server's plan subscription or
 * of the account's usage subscription: flag the server owner's account. An
 * outside customer's failed payment (#105) is not a debt of the partner
 * whose account owns the server: only that server stops.
 */
export function flagFailedPayment(
	deps: AccountUnpaidDeps,
	owner: { partner?: unknown; userId: { toString: () => string } },
	subscriptionId: string,
	reason: string
): Promise<void> {
	if (owner.partner) {
		return Promise.resolve();
	}
	const userId = owner.userId.toString();
	return flagPastDueSubscription(deps, { reason, subscriptionId, userId });
}

/** A usage order Polar gave up on (voided unpaid): flag the account. */
export async function flagUnpaidOrder(
	invoices: UnpaidInvoicePort,
	input: UnpaidInvoiceInput & { orderId: string }
): Promise<void> {
	await invoices.open(input);
	log.info("account flagged unpaid", {
		orderId: input.orderId,
		subscriptionId: input.subscriptionId,
		userId: input.userId,
	});
}

/**
 * A paid order clears its own row, and the subscription's past-due row
 * once Polar reports the subscription active again (all open orders paid).
 */
export async function settlePaidOrder(
	deps: AccountUnpaidDeps,
	order: { id: string; subscriptionId: string | null },
	now = new Date()
): Promise<void> {
	if (order.id) {
		await deps.invoices.settleOrder(order.id, now);
	}
	if (order.subscriptionId) {
		await settleRecoveredSubscription(deps, order.subscriptionId, now);
	}
}

/** Settles what Polar has as paid of the account's past-due rows (may throw). */
export async function recheckOpenInvoices(
	deps: AccountUnpaidDeps,
	userId: string
): Promise<void> {
	for (const subscriptionId of await deps.invoices.openPastDue(userId)) {
		await settleRecoveredSubscription(deps, subscriptionId);
	}
}

/**
 * Clears the past-due row of a subscription once Polar reports it active
 * right now (an "active" event can be a late one from before the failure),
 * or ended with every invoice paid (#210: it never turns active again).
 * A failed lookup throws, so Polar retries the webhook.
 */
export async function settleRecoveredSubscription(
	deps: AccountUnpaidDeps,
	subscriptionId: string,
	now = new Date()
): Promise<void> {
	const { invoices, polar } = deps;
	if (!(polar && (await invoices.hasOpenPastDue(subscriptionId)))) {
		return;
	}
	const live = await polar.subscriptions.get({ id: subscriptionId });
	if (
		RECOVERED_STATUSES.has(live.status) ||
		(await endedAndPaid(polar, live))
	) {
		await invoices.settlePastDue(subscriptionId, now);
	}
}
