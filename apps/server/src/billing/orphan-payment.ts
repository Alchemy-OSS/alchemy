import type { PolarClient } from "@alchemy/auth/lib/payments";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	GameServer,
	type GameServerDoc,
	GONE_SERVER_STATUSES,
} from "@alchemy/db/models/game-server.model";

import { createLogger, errorMessage } from "../lib/logger";
import { waitWithLease } from "../lib/server-action-lock";
import { logActivity } from "../services/activity";
import { checkoutOrder, refundRest } from "./checkout-refund";
import type { PaymentEvent } from "./payment-binding";
import { planDifferenceWaits } from "./plan-difference";
import type { RejectedPaymentDeps } from "./rejected-payment";
import { revokeLater } from "./revoke-outbox";
import { revokeSubscription } from "./transfer-settlement";

/**
 * Payments that arrive for a server that is deleted already: the owner
 * deleted it while the payment page was open, so they bought nothing. The
 * payment is refunded in full (#265) and its subscription is ended.
 */

const log = createLogger("billing.orphan-payment");

const ORPHAN_ACTIVITY = "billing.revoked";
const LEASE_MS = 60_000;

/**
 * An older order is not refunded by itself: Polar gives up on a webhook
 * long before, and servers deleted before `paidSubscriptionIds` existed
 * cannot tell that the subscription once paid for them.
 */
const REFUND_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

/** Whether the subscription pays or ever paid for the server. */
function everPaidFor(server: GameServerDoc, subscriptionId: string): boolean {
	const { billing, ownershipTransferSettlement, transferSubscriptionIds } =
		server;
	return Boolean(
		billing?.subscriptionId === subscriptionId ||
			billing?.paidSubscriptionIds?.includes(subscriptionId) ||
			transferSubscriptionIds?.includes(subscriptionId) ||
			ownershipTransferSettlement?.oldSubscriptionId === subscriptionId
	);
}

/** Refund the checkout that opened a subscription nobody used; the cents. */
async function refundOrphan(
	polar: PolarClient,
	server: GameServerDoc,
	input: PaymentEvent
): Promise<number> {
	const order = await checkoutOrder(polar, input);
	const createdAt = order?.createdAt ? new Date(order.createdAt).getTime() : 0;
	if (createdAt && Date.now() - createdAt > REFUND_MAX_AGE_MS) {
		log.error("old payment for a deleted server not refunded; look at it", {
			orderId: order?.id,
			serverId: server._id.toString(),
			subscriptionId: input.subscriptionId,
		});
		return 0;
	}
	return await refundRest(
		polar,
		order,
		"Payment for a server that was deleted before it was paid"
	);
}

/** Tells the operators about a refund that failed, once per subscription. */
async function alertFailedRefund(
	{ alert }: RejectedPaymentDeps,
	server: GameServerDoc,
	subscriptionId: string
): Promise<void> {
	if (!alert) {
		return;
	}
	const claimed = await GameServer.updateOne(
		{
			_id: server._id,
			"billing.rejectedSubscriptionIds": { $ne: subscriptionId },
		},
		{ $addToSet: { "billing.rejectedSubscriptionIds": subscriptionId } }
	).exec();
	if (claimed.modifiedCount !== 1) {
		return;
	}
	await alert({
		key: `orphan_refund:${subscriptionId}`,
		message: `Subscription ${subscriptionId} was paid for server ${server._id.toString()}, which was deleted before the payment arrived. The refund failed. It is tried again when Polar repeats the event; check the order at Polar and refund it by hand if it is still not refunded.`,
		title: "Refund for a deleted server failed",
	});
}

/** Whether the end of this subscription is in the server's activity. */
async function endLogged(
	server: GameServerDoc,
	subscriptionId: string
): Promise<boolean> {
	return Boolean(
		await ActivityLog.exists({
			"metadata.subscriptionId": subscriptionId,
			serverId: server._id,
			type: ORPHAN_ACTIVITY,
		}).exec()
	);
}

/**
 * End a subscription paid for a server that is gone, without a refund
 * (an add-on). Never throws: a revoke that failed is queued. Repeated
 * events change and log nothing twice.
 */
export async function revokeOrphan(
	polar: PolarClient | null,
	server: GameServerDoc,
	subscriptionId: string | null | undefined,
	refundedCents = 0
): Promise<void> {
	const serverId = server._id.toString();
	log.warn("payment for deleted server", {
		refundedCents,
		serverId,
		subscriptionId,
	});
	if (!(polar && subscriptionId)) {
		return;
	}
	let ended = true;
	try {
		await revokeSubscription(polar, subscriptionId);
	} catch (error) {
		ended = false;
		const what = "orphan subscription revoke failed";
		await revokeLater(what, { error, serverId, subscriptionId });
	}
	if (
		refundedCents === 0 &&
		(!ended || (await endLogged(server, subscriptionId)))
	) {
		return;
	}
	await logActivity({
		message:
			refundedCents > 0
				? "Payment refunded and subscription ended: the server was deleted before the payment arrived"
				: "Subscription revoked: server was deleted before payment",
		metadata:
			refundedCents > 0
				? { refundedCents, subscriptionId }
				: { subscriptionId },
		serverId,
		type: ORPHAN_ACTIVITY,
	});
}

/** Refund an orphan payment, then end its subscription even if that failed. */
async function refundAndEnd(
	deps: RejectedPaymentDeps,
	polar: PolarClient,
	server: GameServerDoc,
	input: PaymentEvent & { subscriptionId: string }
): Promise<void> {
	const { subscriptionId } = input;
	let failure: unknown = null;
	let refunded = 0;
	try {
		refunded = await refundOrphan(polar, server, input);
	} catch (error) {
		failure = error;
		log.error("refund for a deleted server failed", {
			error: errorMessage(error),
			serverId: server._id.toString(),
			subscriptionId,
		});
	}
	await revokeOrphan(polar, server, subscriptionId, refunded);
	if (failure) {
		await alertFailedRefund(deps, server, subscriptionId);
		throw failure;
	}
}

/**
 * A plan payment for a server that is deleted or being deleted. Returns
 * false when the server is not gone. One that never paid for the server is
 * refunded, once however often its events come, and always ended. When the
 * refund fails the operators are told and the error is thrown at the end,
 * so Polar sends the event again.
 */
export async function settleGonePayment(
	deps: RejectedPaymentDeps,
	server: GameServerDoc,
	input: PaymentEvent
): Promise<boolean> {
	if (!GONE_SERVER_STATUSES.includes(server.status)) {
		return false;
	}
	const subscriptionId = input.subscriptionId ?? null;
	// Money review #4: a usage subscription the deleted server was bound to
	// ends at the period end (its final usage is invoiced), like one whose
	// plan change waits for its invoice (#218); only a checkout paid after
	// the delete is an orphan.
	if (
		subscriptionId &&
		server.billing?.subscriptionId === subscriptionId &&
		(server.billing.mode === "usage" || planDifferenceWaits(server.billing))
	) {
		return true;
	}
	const { polar } = deps;
	if (!(polar && subscriptionId) || everPaidFor(server, subscriptionId)) {
		await revokeOrphan(polar, server, subscriptionId);
		return true;
	}
	await waitWithLease(`orphan-payment:${subscriptionId}`, LEASE_MS, () =>
		refundAndEnd(deps, polar, server, { ...input, subscriptionId })
	);
	return true;
}
