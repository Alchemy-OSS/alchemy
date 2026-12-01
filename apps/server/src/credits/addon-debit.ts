import { getAddon } from "@alchemy/shared/addons";
import { creditsMonth, creditsToMillicredits } from "@alchemy/shared/credits";
import {
	addonCreditCost,
	type CreditsConfig,
} from "@alchemy/shared/credits-config";

import { addonNotCreditPaid } from "./errors";
import type { CreditsWallet } from "./wallet";

export interface AddonMonthCharge {
	/** The wallet that pays (the server owner). */
	accountId: string;
	addonId: string;
	/** Any moment in the month being paid (UTC). */
	at: Date;
	serverId: string;
}

/** "charged" now, "duplicate" when this month was already paid, "billing_off" when nothing is charged. */
export type AddonMonthOutcome = "charged" | "duplicate" | "billing_off";

/** Charge id of one add-on month of one server: the same month is never charged twice. */
export function addonChargeId(charge: AddonMonthCharge): string {
	return `addon:${charge.addonId}:${charge.serverId}:${creditsMonth(charge.at)}`;
}

/**
 * Pay one month of a credit-paid add-on from the owner's wallet. Throws
 * `addon_not_credit_paid` for an add-on without a credit price, and
 * `credits_empty` or `credits_unavailable` when the wallet cannot pay.
 */
export async function chargeAddonMonth(
	wallet: CreditsWallet,
	config: Pick<CreditsConfig, "addonCreditCosts">,
	charge: AddonMonthCharge
): Promise<AddonMonthOutcome> {
	const cost = addonCreditCost(config, charge.addonId);
	if (!cost) {
		throw addonNotCreditPaid(charge.addonId);
	}
	if (!wallet.billingEnabled) {
		return "billing_off";
	}
	const name = getAddon(charge.addonId)?.name ?? charge.addonId;
	return await wallet.debit(charge.accountId, {
		amount: creditsToMillicredits(cost.credits),
		at: charge.at,
		id: addonChargeId(charge),
		kind: "addon",
		label: `${name} (${creditsMonth(charge.at)})`,
		serverId: charge.serverId,
	});
}
