import type { PolarWebhookHandlers } from "@alchemy/auth";
import type { PolarClient } from "@alchemy/auth/lib/payments";

import { createLogger, errorMessage } from "../lib/logger";
import { boundServer } from "./usage-account";

/**
 * A plan payment that was refunded in full (#35): the server is no longer
 * paid, but a refund alone leaves the Polar subscription active, so the
 * server would go on running and be charged again next month. The
 * subscription is ended, which suspends the server like any other ended
 * subscription.
 */

const log = createLogger("billing.refunds");

type RefundedOrder = Parameters<
	NonNullable<PolarWebhookHandlers["onOrderRefunded"]>
>[0]["data"];

/** An order may be stored a moment before the period it pays for starts. */
const PERIOD_SLACK_MS = 60 * 60_000;

/**
 * Whether the refund takes back the payment of the running period: the
 * whole order, and not one of an earlier period. Part refunds (an
 * ownership transfer, goodwill) leave the server paid.
 */
export function refundEndsPlan(
	order: Pick<RefundedOrder, "createdAt" | "status" | "subscription">
): boolean {
	if (order.status !== "refunded") {
		return false;
	}
	const start = order.subscription?.currentPeriodStart;
	return (
		!start ||
		new Date(order.createdAt).getTime() >=
			new Date(start).getTime() - PERIOD_SLACK_MS
	);
}

export interface RefundDeps {
	polar: PolarClient | null;
	/** `BillingService.suspend`. */
	suspend: (
		serverId: string | null,
		subscriptionId: string,
		reason: string
	) => Promise<void>;
}

/**
 * Ends the plan subscription of a refunded order and suspends its server.
 * Only the subscription a server is bound to counts: an old owner's, an
 * add-on's or an hourly one is left alone. A failed call throws, so Polar
 * sends the webhook again.
 */
export async function endRefundedPlan(
	deps: RefundDeps,
	order: RefundedOrder
): Promise<void> {
	const { subscriptionId } = order;
	if (!(subscriptionId && deps.polar && refundEndsPlan(order))) {
		return;
	}
	const server = await boundServer(subscriptionId);
	if (server?.billing.mode !== "subscription") {
		return;
	}
	try {
		await deps.polar.subscriptions.revoke({ id: subscriptionId });
	} catch (error) {
		// Ended already (a repeated webhook, or ended together with the refund).
		const live = await deps.polar.subscriptions.get({ id: subscriptionId });
		if (live.status !== "canceled") {
			log.error("ending a refunded subscription failed", {
				error: errorMessage(error),
				serverId: server._id.toString(),
				subscriptionId,
			});
			throw error;
		}
	}
	await deps.suspend(null, subscriptionId, "the payment was refunded");
}
