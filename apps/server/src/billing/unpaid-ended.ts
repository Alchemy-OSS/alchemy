import type { PolarClient } from "@alchemy/auth/lib/payments";

/** Polar statuses of a subscription that can never be paid again. */
export const ENDED_STATUSES: ReadonlySet<string> = new Set([
	"canceled",
	"incomplete_expired",
]);

/** Orders that owe nothing; "pending" and "void" ones were never paid. */
const SETTLED_ORDERS: ReadonlySet<string> = new Set([
	"paid",
	"partially_refunded",
	"refunded",
]);

/** The most orders one page holds: over eight years of monthly invoices. */
const ORDER_PAGE = 100;

/**
 * #210: whether every invoice of a subscription that has ended is paid. Such
 * a subscription never turns active again, so its orders have to say it: the
 * newest one is paid and no other is open or was given up on.
 */
export async function endedAndPaid(
	polar: PolarClient,
	subscription: { id: string; status: string }
): Promise<boolean> {
	if (!ENDED_STATUSES.has(subscription.status)) {
		return false;
	}
	const page = await polar.orders.list({
		limit: ORDER_PAGE,
		sorting: ["-created_at"],
		subscriptionId: subscription.id,
	});
	const orders = page.result.items;
	return (
		orders[0]?.status === "paid" &&
		orders.every(({ status }) => SETTLED_ORDERS.has(status))
	);
}
