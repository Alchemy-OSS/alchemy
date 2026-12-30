import type { PolarClient } from "@alchemy/auth/lib/payments";

/**
 * What still runs on a Polar customer. Alchemy shares its Polar organization
 * with other A Major products (#53), so one customer can carry subscriptions
 * of several of them. Before an account leaves a customer, or a customer is
 * deleted with its account, these are looked at (#89).
 */

/** Subscription statuses that bill nothing any more. */
const ENDED_STATUSES: ReadonlySet<string> = new Set([
	"canceled",
	"incomplete",
	"incomplete_expired",
	"unpaid",
]);

const PAGE_SIZE = 100;

export interface RunningSubscription {
	id: string;
	metadata: Record<string, unknown>;
	productId: string;
}

/** Every subscription of the customer that has not ended. */
export async function runningSubscriptions(
	polar: Pick<PolarClient, "subscriptions">,
	customer: { customerId: string } | { externalCustomerId: string }
): Promise<RunningSubscription[]> {
	const running: RunningSubscription[] = [];
	const pages = await polar.subscriptions.list({
		...customer,
		limit: PAGE_SIZE,
	});
	for await (const page of pages) {
		for (const { id, metadata, productId, status } of page.result.items) {
			if (!ENDED_STATUSES.has(status)) {
				running.push({ id, metadata, productId });
			}
		}
	}
	return running;
}

/**
 * Whether the customer ever ordered something that is not one of Alchemy's
 * products (`productIds`). A one-time purchase leaves no subscription, but
 * the customer record still belongs to that product too.
 */
export async function orderedElsewhere(
	polar: Pick<PolarClient, "orders">,
	customerId: string,
	productIds: ReadonlySet<string>
): Promise<boolean> {
	const pages = await polar.orders.list({ customerId, limit: PAGE_SIZE });
	for await (const page of pages) {
		if (
			page.result.items.some(
				({ productId }) => productId && !productIds.has(productId)
			)
		) {
			return true;
		}
	}
	return false;
}

/**
 * Whether a subscription is Alchemy's. One that names a server counts too,
 * so a product that has left `POLAR_PRODUCTS` is still recognised.
 */
export function isAlchemySubscription(
	{ metadata, productId }: Pick<RunningSubscription, "metadata" | "productId">,
	productIds: ReadonlySet<string>
): boolean {
	return productIds.has(productId) || typeof metadata.serverId === "string";
}

/**
 * Whether an Alchemy subscription still runs on the customer. Without
 * configured products nothing can be told apart: true.
 */
export async function alchemyRunsOn(
	polar: Pick<PolarClient, "subscriptions">,
	customerId: string,
	productIds: ReadonlySet<string>
): Promise<boolean> {
	if (productIds.size === 0) {
		return true;
	}
	const running = await runningSubscriptions(polar, { customerId });
	return running.some((sub) => isAlchemySubscription(sub, productIds));
}
