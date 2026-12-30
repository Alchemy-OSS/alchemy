import type { PolarClient } from "@alchemy/auth/lib/payments";

/** What a checkout refund reads of a Polar order. */
export interface CheckoutOrder {
	/** Set on the first order of a checkout only (null on renewals). */
	checkoutId?: string | null;
	createdAt?: Date | null;
	id: string;
	netAmount: number;
	refundedAmount?: number;
	status?: string;
}

/** Orders no money was taken for (yet): there is nothing to give back. */
const UNPAID_ORDER_STATUSES = new Set(["draft", "pending", "void"]);

export interface CheckoutPayment {
	checkoutId?: string | null;
	/** The paid order of the event itself, used when Polar does not list it. */
	order?: CheckoutOrder | null;
	subscriptionId?: string | null;
}

/**
 * The paid first order of the checkout that opened the subscription, as
 * Polar shows it now. Security HIGH: never a later one (a renewal or a
 * usage invoice).
 */
export async function checkoutOrder(
	polar: PolarClient,
	payment: CheckoutPayment
): Promise<CheckoutOrder | null> {
	const { checkoutId, order, subscriptionId } = payment;
	if (!(checkoutId && subscriptionId)) {
		return null;
	}
	const page = await polar.orders.list({ limit: 10, subscriptionId });
	const listed = page.result.items.find(
		(each) =>
			each.checkoutId === checkoutId && !UNPAID_ORDER_STATUSES.has(each.status)
	);
	return listed ?? (order?.checkoutId === checkoutId ? order : null);
}

/**
 * Refund what is left of an order and return the cents. Safe to repeat,
 * also after a part refund: only the rest is refunded. Callers hold a lease
 * of the subscription, so two events of one payment do not both refund it.
 */
export async function refundRest(
	polar: PolarClient,
	order: CheckoutOrder | null,
	comment: string
): Promise<number> {
	const left = order ? order.netAmount - (order.refundedAmount ?? 0) : 0;
	if (!order || left <= 0) {
		return 0;
	}
	await polar.refunds.create({
		amount: left,
		comment,
		orderId: order.id,
		reason: "customer_request",
		revokeBenefits: false,
	});
	return left;
}
