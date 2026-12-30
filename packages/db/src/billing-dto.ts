import type { GameServerDto } from "@alchemy/shared/api";

import type { GameServerBilling } from "./models/game-server-billing";

type BillingFields = Partial<
	Pick<
		GameServerBilling,
		"currentPeriodEnd" | "endingSubscriptionId" | "mode" | "subscriptionId"
	>
>;

/** `GameServerDto.billing` of a stored server. */
export function billingDto(
	billing: BillingFields | null | undefined
): GameServerDto["billing"] {
	const subscriptionId = billing?.subscriptionId ?? null;
	const periodEnd = billing?.currentPeriodEnd;
	return {
		// Issue #165: an earlier subscription's cancellation does not count.
		...(subscriptionId && billing?.endingSubscriptionId === subscriptionId
			? { cancelAtPeriodEnd: true }
			: {}),
		currentPeriodEnd: periodEnd ? new Date(periodEnd).toISOString() : null,
		mode: billing?.mode ?? "free",
		subscriptionId,
	};
}
