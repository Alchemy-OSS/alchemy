import type { PolarClient } from "@alchemy/auth/lib/payments";
import { createLogger, errorMessage } from "../lib/logger";

const log = createLogger("billing");

type SubscriptionReader = Pick<PolarClient, "subscriptions">;

/**
 * #64 out-of-order webhooks: a `past_due` / `unpaid` update delivered (or
 * retried) after the payment that settled it would suspend a paid server.
 * True when Polar says the subscription is active right now, so the stale
 * lapse is skipped. A failed lookup throws, so Polar retries the webhook:
 * after a stale event no later `active` update would lift the suspension.
 */
export async function lapseIsStale(
	polar: SubscriptionReader | null,
	subscriptionId: string
): Promise<boolean> {
	if (!polar) {
		return false;
	}
	try {
		const live = await polar.subscriptions.get({ id: subscriptionId });
		if (live.status === "active" || live.status === "trialing") {
			log.warn("ignoring stale lapse event; subscription is active", {
				status: live.status,
				subscriptionId,
			});
			return true;
		}
		return false;
	} catch (error) {
		log.error("lapse check lookup failed", {
			error: errorMessage(error),
			subscriptionId,
		});
		throw error;
	}
}
