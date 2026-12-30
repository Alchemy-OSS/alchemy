import type { PolarClient } from "@alchemy/auth/lib/payments";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import type { GameServerTransferSettlement } from "@alchemy/db/models/game-server-transfer";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { remainingShare } from "@alchemy/shared/plan-addons";

import { createLogger, errorMessage } from "../lib/logger";
import { logActivity } from "../services/activity";
import {
	finishOwnerChange,
	keepFormerOwnerAsMember,
	transferBillingDecision,
	transferOutcome,
} from "../services/ownership-transfer";
import type { AppDeps } from "../types";
import { meterServerUntilNow } from "./usage";
import { liveBoundServers } from "./usage-account";

const log = createLogger("transfer-settlement");

/**
 * The change of owner of a paid server, and the end of the old owner's
 * billing after it.
 *
 * {@link switchPaidOwner} is ONE compare-and-set update that moves `userId`
 * and the payer binding (`billing.subscriptionId`, `polarCustomerId`,
 * `checkoutId`, `currentPeriodEnd`) to the new owner and records what is
 * left to end of the old owner's billing (`ownershipTransferSettlement`).
 * {@link settleTransfer} then ends it: a subscription is revoked after the
 * unused part of its period is refunded; a usage subscription is set to
 * end at its period end when no other live server uses it. Until that is
 * done the old owner may be billed too, never nobody; a failure is
 * recorded and retried (the webhook again, the maintenance loop), and a
 * subscription that waits for the retry no longer renews.
 */

/** How long one process holds a settlement before another may retry it. */
const SETTLE_LEASE_MS = 60_000;

/** Polar subscription statuses of a subscription that has ended. */
const ENDED_STATUSES = new Set(["canceled", "incomplete_expired", "revoked"]);

type Deps = Pick<AppDeps, "billing" | "bus">;

/** The payer binding the new owner brings (their subscription). */
export interface NewPayerBinding {
	currentPeriodEnd: Date | null;
	polarCustomerId: string | null;
	subscriptionId: string;
}

/**
 * Refund of the unused part of the old subscription's period at `at`:
 * what its last payment actually paid for it ({@link periodPaidCents}, after any
 * discount; Security LOW 4: not the plan's list price) times the share of
 * the period still to run, never more than what is left to refund of it.
 */
export function transferRefundCents(input: {
	at: Date;
	paidCents: number;
	periodEnd: Date | null;
	refundableCents: number;
}): number {
	if (!input.periodEnd || input.refundableCents <= 0) {
		return 0;
	}
	const share = remainingShare(input.periodEnd, input.at);
	const cents = Math.round(Math.max(0, input.paidCents) * share);
	return Math.max(0, Math.min(cents, input.refundableCents));
}

/** What the refund of a period reads of a Polar order. */
interface PeriodOrder {
	billingReason?: string;
	items?: { amount: number; proration?: boolean }[];
	netAmount: number;
}

/**
 * What an order paid for its period itself (#231): not for the difference
 * of a plan change of the period before, which is a prorated line on the
 * same invoice. A discount counts for every line alike.
 */
export function periodPaidCents(order: PeriodOrder): number {
	const items = order.items ?? [];
	const total = items.reduce((sum, item) => sum + item.amount, 0);
	const period = items
		.filter((item) => !item.proration)
		.reduce((sum, item) => sum + item.amount, 0);
	return total > 0 && period > 0
		? Math.round((order.netAmount * period) / total)
		: order.netAmount;
}

/** The order that paid for the period: never one for a plan change alone. */
export function periodOrder<T extends PeriodOrder>(
	newestFirst: readonly T[]
): T | undefined {
	return (
		newestFirst.find(
			(order) => order.billingReason !== "subscription_update"
		) ?? newestFirst[0]
	);
}

/**
 * Move a paid server to the target of its pending transfer, who now pays
 * with `binding`. `checkoutId` is the target's paid checkout (null: they
 * joined their usage account at accept). Returns the updated server, or
 * null when the update matched nothing (the transfer was canceled or
 * expired, the target is no longer a member, the billing changed, or
 * another event won): the owner has not changed then.
 */
export async function switchPaidOwner(
	deps: Deps,
	server: GameServerDoc,
	input: { binding: NewPayerBinding; checkoutId: string | null; now?: Date }
): Promise<GameServerDoc | null> {
	const now = input.now ?? new Date();
	const transfer = server.ownershipTransfer;
	const decision = transferBillingDecision(deps.billing.mode, server);
	if (
		!(transfer?.id && decision.allowed) ||
		decision.payment === "none" ||
		transfer.toUserId === server.userId
	) {
		return null;
	}
	const oldOwnerId = server.userId;
	const newOwnerId = transfer.toUserId;
	const target = await ServerMember.exists({
		serverId: server._id,
		userId: newOwnerId,
	}).exec();
	if (!target) {
		return null;
	}
	if (decision.payment === "usage") {
		// Every minute up to the switch is billed to the old owner.
		await meterServerUntilNow(server._id, now);
	}
	await keepFormerOwnerAsMember(server._id, oldOwnerId, newOwnerId);
	const settlement: GameServerTransferSettlement = {
		attempts: 0,
		checkoutId: input.checkoutId,
		fromUserId: oldOwnerId,
		lastError: null,
		leaseUntil: null,
		oldPeriodEnd: server.billing?.currentPeriodEnd ?? null,
		oldSubscriptionId: server.billing?.subscriptionId ?? null,
		payment: decision.payment,
		planId: server.planId,
		planLocation: server.location,
		refund: null,
		switchedAt: now,
		toUserId: newOwnerId,
		transferId: transfer.id,
	};
	const filter: Record<string, unknown> = {
		...decision.filter,
		_id: server._id,
		"ownershipTransfer.expiresAt": { $gt: now },
		"ownershipTransfer.id": transfer.id,
		"ownershipTransfer.toUserId": newOwnerId,
		...(input.checkoutId
			? {
					"ownershipTransfer.checkoutId": input.checkoutId,
					"ownershipTransfer.status": "awaiting_payment",
				}
			: {}),
		ownershipTransferSettlement: null,
		// The paid checkout sells the plan it was opened for (#230).
		planId: input.checkoutId
			? (transfer.planId ?? server.planId)
			: server.planId,
		status: { $nin: ["deleted", "deleting", "pending_payment"] },
		userId: oldOwnerId,
	};
	const updated = (await GameServer.findOneAndUpdate(
		filter,
		{
			// Security HIGH: remembered for good, so a later payment event of
			// this subscription is never taken for an orphan and refunded.
			$addToSet: { transferSubscriptionIds: input.binding.subscriptionId },
			$set: {
				"billing.checkoutId": input.checkoutId,
				"billing.currentPeriodEnd": input.binding.currentPeriodEnd,
				"billing.polarCustomerId": input.binding.polarCustomerId,
				"billing.subscriptionId": input.binding.subscriptionId,
				ownershipTransfer: null,
				ownershipTransferOutcome: transferOutcome(
					"completed",
					{ fromUserId: oldOwnerId, toUserId: newOwnerId },
					now
				),
				ownershipTransferSettlement: settlement,
				userId: newOwnerId,
			},
		},
		{ returnDocument: "after" }
	).exec()) as GameServerDoc | null;
	if (!updated) {
		return null;
	}
	await finishOwnerChange(deps, server._id, oldOwnerId, newOwnerId);
	// #228: the old owner may have canceled, which ends a monthly host too.
	await deps.billing.renewHost(updated);
	await logActivity({
		message: "Ownership moved to the new owner, who now pays for the server",
		metadata: {
			checkoutId: input.checkoutId,
			fromUserId: oldOwnerId,
			payment: decision.payment,
			subscriptionId: input.binding.subscriptionId,
			toUserId: newOwnerId,
		},
		serverId: server._id.toString(),
		type: "ownership.transferred",
		userId: newOwnerId,
	});
	return updated;
}

/** Take the settlement of `serverId` for this process, or null. */
async function leaseSettlement(
	serverId: GameServerDoc["_id"],
	now: Date
): Promise<GameServerTransferSettlement | null> {
	const leased = await GameServer.findOneAndUpdate(
		{
			_id: serverId,
			$or: [
				{ "ownershipTransferSettlement.leaseUntil": null },
				{ "ownershipTransferSettlement.leaseUntil": { $lte: now } },
			],
			"ownershipTransferSettlement.switchedAt": { $type: "date" },
		},
		{
			$inc: { "ownershipTransferSettlement.attempts": 1 },
			$set: {
				"ownershipTransferSettlement.leaseUntil": new Date(
					now.getTime() + SETTLE_LEASE_MS
				),
			},
		},
		{ returnDocument: "after" }
	)
		.lean<{ ownershipTransferSettlement: GameServerTransferSettlement }>()
		.exec();
	return leased?.ownershipTransferSettlement ?? null;
}

/**
 * Refund the unused part of the old subscription's last payment. The
 * refund is recorded before it is sent and sent only while Polar shows
 * that order refunded less than the recorded target, so a retry never
 * refunds twice. Returns the cents refunded by this call.
 */
async function refundOldPeriod(
	polar: PolarClient,
	serverId: GameServerDoc["_id"],
	settlement: GameServerTransferSettlement
): Promise<number> {
	const subscriptionId = settlement.oldSubscriptionId;
	if (!subscriptionId) {
		return 0;
	}
	let { refund } = settlement;
	if (!refund) {
		const page = await polar.orders.list({ limit: 10, subscriptionId });
		const order = periodOrder(page.result.items);
		if (!order) {
			return 0;
		}
		const refunded = order.refundedAmount ?? 0;
		const cents = transferRefundCents({
			at: new Date(settlement.switchedAt),
			paidCents: periodPaidCents(order),
			periodEnd: settlement.oldPeriodEnd
				? new Date(settlement.oldPeriodEnd)
				: null,
			refundableCents: order.netAmount - refunded,
		});
		if (cents <= 0) {
			return 0;
		}
		refund = { orderId: order.id, targetRefundedCents: refunded + cents };
		await GameServer.updateOne(
			{
				_id: serverId,
				"ownershipTransferSettlement.transferId": settlement.transferId,
			},
			{ $set: { "ownershipTransferSettlement.refund": refund } }
		).exec();
	}
	const order = await polar.orders.get({ id: refund.orderId });
	const missing = refund.targetRefundedCents - (order.refundedAmount ?? 0);
	if (missing <= 0) {
		return 0;
	}
	await polar.refunds.create({
		amount: missing,
		comment: "Unused part of the period of a server handed to a new owner",
		orderId: refund.orderId,
		reason: "customer_request",
		revokeBenefits: false,
	});
	return missing;
}

/** Revoke a subscription now; one Polar already ended counts as done. */
export async function revokeSubscription(
	polar: PolarClient,
	subscriptionId: string
): Promise<void> {
	try {
		await polar.subscriptions.revoke({ id: subscriptionId });
	} catch (error) {
		const live = await polar.subscriptions.get({ id: subscriptionId });
		if (!(ENDED_STATUSES.has(live.status) || live.endedAt)) {
			throw error;
		}
	}
}

/**
 * End a subscription at its period end, after its last invoice. One that has
 * ended or is set to end already counts as done.
 */
export async function endAtPeriodEnd(
	polar: PolarClient,
	subscriptionId: string
): Promise<void> {
	try {
		await polar.subscriptions.update({
			id: subscriptionId,
			subscriptionUpdate: { cancelAtPeriodEnd: true },
		});
	} catch (error) {
		const live = await polar.subscriptions.get({ id: subscriptionId });
		if (!(live.cancelAtPeriodEnd || ENDED_STATUSES.has(live.status))) {
			throw error;
		}
	}
}

/**
 * Usage billing: the old usage subscription ends at its period end (its
 * last usage is still invoiced) when no other live server is bound to it.
 * Like `endUsageSubscription`, but a failure throws so it is retried.
 */
async function endOldUsage(
	polar: PolarClient,
	serverId: GameServerDoc["_id"],
	subscriptionId: string
): Promise<boolean> {
	const others = await liveBoundServers(subscriptionId, serverId);
	if (others.length > 0) {
		return false;
	}
	await polar.subscriptions.update({
		id: subscriptionId,
		subscriptionUpdate: { cancelAtPeriodEnd: true },
	});
	return true;
}

/**
 * End the old owner's billing of a server that changed owner (see the top
 * of this file). Returns false when there was nothing to do or another
 * process holds it; throws when Polar refused, after recording the error
 * (retried later; the new owner keeps the server meanwhile).
 */
export async function settleTransfer(
	polar: PolarClient | null,
	serverId: GameServerDoc["_id"],
	now = new Date()
): Promise<boolean> {
	if (!polar) {
		return false;
	}
	const settlement = await leaseSettlement(serverId, now);
	if (!settlement) {
		return false;
	}
	const filter = {
		_id: serverId,
		"ownershipTransferSettlement.transferId": settlement.transferId,
	};
	const oldSub = settlement.oldSubscriptionId;
	try {
		let refundedCents = 0;
		let ended = false;
		if (oldSub && settlement.payment === "subscription") {
			refundedCents = await refundOldPeriod(polar, serverId, settlement);
			await revokeSubscription(polar, oldSub);
			ended = true;
		} else if (oldSub) {
			ended = await endOldUsage(polar, serverId, oldSub);
		}
		await GameServer.updateOne(filter, {
			$set: { ownershipTransferSettlement: null },
		}).exec();
		await logActivity({
			message:
				settlement.payment === "subscription"
					? "The previous owner's subscription was ended and the unused part of its period refunded"
					: "The previous owner's usage billing of this server ended",
			metadata: { ended, refundedCents, subscriptionId: oldSub },
			serverId: serverId.toString(),
			type: "billing.transfer_settled",
			userId: settlement.fromUserId,
		});
		return true;
	} catch (error) {
		const message = errorMessage(error);
		log.error("ending the previous owner's billing failed", {
			error: message,
			serverId: serverId.toString(),
			subscriptionId: oldSub,
		});
		if (oldSub && settlement.payment === "subscription") {
			// #232: until a retry works, it is at least not renewed.
			await endAtPeriodEnd(polar, oldSub).catch((endError: unknown) =>
				log.error("stopping the previous owner's renewal failed", {
					error: errorMessage(endError),
					subscriptionId: oldSub,
				})
			);
		}
		await GameServer.updateOne(filter, {
			$set: {
				"ownershipTransferSettlement.lastError": message,
				"ownershipTransferSettlement.leaseUntil": null,
			},
		}).exec();
		throw error;
	}
}

/**
 * Maintenance: retry every settlement left by a failure. Never throws
 * (each failure is recorded on its server).
 */
export async function settleOwnershipTransfers(
	polar: PolarClient | null,
	now = new Date()
): Promise<number> {
	if (!polar) {
		return 0;
	}
	const pending = await GameServer.find({
		"ownershipTransferSettlement.switchedAt": { $type: "date" },
	})
		.select({ _id: 1 })
		.lean()
		.exec();
	let settled = 0;
	for (const each of pending) {
		try {
			if (await settleTransfer(polar, each._id, now)) {
				settled += 1;
			}
		} catch {
			// Recorded on the server by settleTransfer; retried next pass.
		}
	}
	return settled;
}
