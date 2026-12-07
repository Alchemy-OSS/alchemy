import type { BillingMode } from "@alchemy/shared/billing-mode";
import {
	type AddonCreditsStore,
	type CreditsSubscription,
} from "../addons/credits-renewal";
import {
	type AddonBillingState,
	ServerRecordBillingState,
} from "../addons/plan-billing";
import type { AddonPayer } from "../addons/quote";
import { ApiHttpError } from "../lib/errors";
import type { AccountAddonRecord } from "./account-addons";

/**
 * The two seams of the `AddonPayment` port that account add-ons
 * (priority support) need, without changing the port:
 *
 * - {@link AccountAddonBillingState}: "pay with the plan" for an account
 *   add-on. There is no account-level plan or meter to bill it on yet, so
 *   it is refused while billing is on; with billing off
 *   (`BILLING_MODE=disabled`, preview and local development) the platform
 *   bills nothing at all and the add-on simply switches.
 * - {@link observeCreditsStore}: every change of a credit-paid
 *   subscription (start, stop, monthly renewal, payment needed, removal)
 *   is mirrored onto the account add-on record, so the mark follows what
 *   was really paid.
 */

function accountPlanBillingUnavailable(): ApiHttpError {
	return new ApiHttpError(
		503,
		"addon_billing_unavailable",
		"This add-on cannot be paid with the plan on this platform"
	);
}

export class AccountAddonBillingState implements AddonBillingState {
	private readonly billingEnabled: boolean;
	private readonly servers: AddonBillingState;

	constructor(
		billingEnabled: boolean,
		servers?: AddonBillingState,
		/** The platform's `BILLING_MODE`, for the server-billed fallback. */
		billingMode?: BillingMode
	) {
		this.billingEnabled = billingEnabled;
		this.servers =
			servers ??
			new ServerRecordBillingState({
				billingMode:
					billingMode ?? (billingEnabled ? "subscription" : "disabled"),
			});
	}

	setUnits(payer: AddonPayer, addonId: string, units: number): Promise<void> {
		if (payer.serverId) {
			return this.servers.setUnits(payer, addonId, units);
		}
		// Stopping never needs a bill; starting needs one while billing is on.
		if (units > 0 && this.billingEnabled) {
			return Promise.reject(accountPlanBillingUnavailable());
		}
		return Promise.resolve();
	}
}

/** The record fields a credit-paid subscription decides. */
export function recordFromCredits(
	subscription: CreditsSubscription
): Pick<AccountAddonRecord, "paidUntil" | "status"> {
	const renewing =
		subscription.status === "active" ||
		subscription.status === "payment_needed";
	return {
		// A renewal without enough credits does not move `nextChargeAt`, so
		// the paid period (and the mark) ends at the last paid charge.
		paidUntil: subscription.nextChargeAt,
		status: renewing ? "on" : "off",
	};
}

export type CreditsChangeListener = (
	subscription: CreditsSubscription
) => Promise<void>;

/**
 * The credits store with a listener called after every saved account
 * subscription (server add-ons pass through untouched).
 */
export function observeCreditsStore(
	inner: AddonCreditsStore,
	listener: CreditsChangeListener
): AddonCreditsStore {
	return {
		due: (now) => inner.due(now),
		find: (payer, addonId) => inner.find(payer, addonId),
		save: async (subscription) => {
			await inner.save(subscription);
			if (subscription.serverId === null) {
				await listener(subscription);
			}
		},
	};
}
