import type { GameServerDto } from "@alchemy/shared/api";

import { awaitsPayment } from "@/lib/server-status";

/**
 * What unlocks a suspended server (#166):
 *
 * - `pay`: the caller completes the payment;
 * - `owner-pays`: the owner has to, the caller may not;
 * - `extra`: it comes with another server's plan and has no payment itself;
 * - `complimentary`: nobody pays for it, so only support can unlock it.
 */
export type SuspendedKind = "complimentary" | "extra" | "owner-pays" | "pay";

export function suspendedKind(
	server: Pick<GameServerDto, "billing" | "complimentary" | "status">,
	canPay: boolean
): SuspendedKind {
	if (awaitsPayment(server)) {
		return canPay ? "pay" : "owner-pays";
	}
	return server.complimentary ? "complimentary" : "extra";
}

/** The sentence under "Server suspended" for each case. */
export const SUSPENDED_ADVICE: Record<SuspendedKind, string> = {
	complimentary:
		"There is nothing to pay for this server. Contact support to have it unlocked.",
	extra:
		"It is an extra server that comes with another server's plan. It unlocks once that plan and its extra servers are paid for again.",
	"owner-pays":
		"Its plan is not paid. It unlocks once the owner has completed the payment.",
	pay: "Its plan is not paid. Complete the payment to unlock it. If your last payment failed, first update your card under Manage billing in the account menu.",
};
