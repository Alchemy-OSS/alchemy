import type { PolarClient } from "@alchemy/auth/lib/payments";

import { ApiHttpError } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";

const log = createLogger("billing.plan-move");

/**
 * Proration of a plan change made through the app (`changePlan`), passed
 * explicitly so the result does not depend on the organisation's default.
 * Money review #14: `prorate` applies the new product now and adds the
 * prorated difference to the subscription's next invoice, instead of
 * `invoice`, which charged every upgrade at once as its own order with its
 * own payment fee. An upgrade is delivered before its difference is paid;
 * if the next invoice fails, the subscription goes past due and the
 * server is suspended and enters the unpaid grace period like any other
 * failed payment. A downgrade becomes a credit on that next invoice.
 */
export const PLAN_CHANGE_PRORATION = "prorate" as const;

const billingFailed = (message: string) =>
	new ApiHttpError(502, "billing_failed", message);

/** Polar kept the subscription on its old product. */
export const planNotChanged = () =>
	billingFailed(
		"The subscription could not be changed. Nothing was changed; please try again."
	);

/**
 * Move a subscription to another product; whether it is on that product now.
 *
 * The answer of a change that was made can be lost (#303). Treated as a
 * failure, the next billing event would suspend the server for a product
 * that is not its plan's, so after an error the subscription is read. When
 * that fails too nobody knows yet: this throws without claiming anything,
 * and choosing the plan again ends here with the answer.
 */
export async function moveSubscription(
	polar: PolarClient,
	move: { productId: string; serverId: string; subscriptionId: string }
): Promise<boolean> {
	const { productId, serverId, subscriptionId } = move;
	try {
		await polar.subscriptions.update({
			id: subscriptionId,
			subscriptionUpdate: {
				productId,
				prorationBehavior: PLAN_CHANGE_PRORATION,
			},
		});
		return true;
	} catch (error) {
		log.error("subscription plan change failed", {
			error: errorMessage(error),
			serverId,
			subscriptionId,
		});
	}
	try {
		const live = await polar.subscriptions.get({ id: subscriptionId });
		return live.productId === productId;
	} catch (error) {
		log.error("subscription lookup failed after a plan change", {
			error: errorMessage(error),
			serverId,
			subscriptionId,
		});
		throw billingFailed(
			"We could not check whether your plan was changed. Please choose the new plan again in a minute."
		);
	}
}
