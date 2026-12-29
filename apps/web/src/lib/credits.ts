import { isReleased } from "@alchemy/shared/release";

import { useBillingEnabled } from "./use-billing";

/** Paying with credits is on sale (`PAY_WITH_STATUS.credits`). */
export const CREDITS_RELEASED = isReleased("credits");

/** Whether Account > Credits is there: credits released, and billing on here. */
export function useCreditsAvailable(): boolean {
	const billingEnabled = useBillingEnabled();
	return CREDITS_RELEASED && billingEnabled;
}
