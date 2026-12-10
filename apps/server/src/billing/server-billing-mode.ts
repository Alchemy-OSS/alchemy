import type { ServerBillingMode } from "@alchemy/db/models/game-server-billing";
import type { BillingMode } from "@alchemy/shared/billing-mode";

/**
 * Money review #13: the billing mode of a new server. A server is paid by
 * the deploy's configured mode (`BILLING_MODE`); it is only "free" through
 * the operator paths that already exist: billing turned off for the whole
 * platform (`BILLING_MODE=disabled`) or a trial server, which the trial
 * service only allows when the operator turned trials on
 * (`TRIAL_ENABLED=1`). The record has no default any more, so a create
 * that forgets the mode fails instead of making a free server.
 */
export function serverBillingMode(
	input: { trial?: boolean | null | undefined },
	platformMode: BillingMode
): ServerBillingMode {
	if (platformMode === "disabled" || input.trial === true) {
		return "free";
	}
	return platformMode;
}
