import { addonCredits, addonPrice } from "@alchemy/shared/addon-prices";

import { ApiHttpError, conflict, notFound } from "../lib/errors";
import {
	type AddonCreditsStore,
	addMonthsUtc,
	applyRenewalStep,
	type CreditsSubscription,
	creditsChargeKey,
	creditsQuantityChange,
	creditsSubscriptionLive,
	type RenewalStep,
	renewalStep,
} from "./credits-renewal";
import { addonHandler } from "./index";
import type { AddonBillingState } from "./plan-billing";
import {
	type AddonPayer,
	type AddonPayMode,
	type AddonQuote,
	quoteAddon,
	soldAddon,
} from "./quote";
import type { Wallet } from "./wallet";

/**
 * Paying for an add-on (add-ons wave, decision 2): one port, two ways.
 *
 * - "plan": a line on the server's own bill (account add-ons: on the
 *   account's), never an order or checkout of its own. The switched
 *   add-ons (Static IP, extra storage) go through their handler path; every
 *   other add-on records its billable units, which the usage meters bill
 *   per unit (see `plan-billing.ts` for the rule per kind of billing).
 * - "credits": from the account's wallet, one charge a month for the
 *   whole quantity. The wallet lives on another branch (eng/credits-wallet);
 *   until it is connected, `NotConnectedWallet` answers `wallet_unavailable`.
 *
 * Every price is per unit: a quantity of 5 costs 5 times the unit price in
 * either way. Whether an add-on may be bought at all (catalog status, trial
 * server, permissions) is the caller's check, done before it calls this
 * port.
 *
 * Static IP and extra storage are paid with the plan only: their handlers
 * have no credits path, so credits answer `pay_mode_unavailable` for them.
 */

export interface AddonPaymentDeps {
	/** Where "plan" payment records billable units (`PlanBillingState`). */
	billingState: AddonBillingState;
	credits: AddonCreditsStore;
	/** Injected clock (tests). */
	now?: () => Date;
	/**
	 * The existing switch pipeline of a handler add-on (`updateServer()` in
	 * `routes/servers.ts`: permission, stack apply, activity).
	 */
	switchHandlerAddon: (
		payer: AddonPayer,
		addonId: string,
		on: boolean
	) => Promise<void>;
	wallet: Wallet;
}

/** What happened when an add-on was started or its quantity changed. */
export interface AddonStartResult {
	/** Credits charged now (credits mode). */
	chargedCents: number;
	mode: AddonPayMode;
	/** Next monthly charge (credits mode). */
	nextChargeAt: Date | null;
}

/** What an add-on is removed with when its credits run out (renewal job). */
export type AddonRemovedHook = (
	subscription: CreditsSubscription
) => Promise<void>;

const PLAN_RESULT: AddonStartResult = {
	chargedCents: 0,
	mode: "plan",
	nextChargeAt: null,
};

/** Handler add-ons bill through the plan only; a credits path would charge twice. */
function assertCreditsPath(addonId: string): void {
	if (addonHandler(addonId)) {
		throw conflict(
			"This add-on can only be paid with the plan",
			"pay_mode_unavailable"
		);
	}
}

function insufficientCredits(message: string): ApiHttpError {
	return new ApiHttpError(402, "wallet_insufficient", message);
}

/** The `AddonPayment` port: quote, start, resize and stop an add-on. */
export class AddonPayment {
	private readonly deps: AddonPaymentDeps;

	constructor(deps: AddonPaymentDeps) {
		this.deps = deps;
	}

	private now(): Date {
		return this.deps.now?.() ?? new Date();
	}

	quote(addonId: string, quantity: number, mode: AddonPayMode): AddonQuote {
		return quoteAddon(addonId, quantity, mode);
	}

	async start(
		payer: AddonPayer,
		addonId: string,
		quantity: number,
		mode: AddonPayMode
	): Promise<AddonStartResult> {
		const quote = quoteAddon(addonId, quantity, mode);
		if (mode === "plan") {
			if (addonHandler(addonId)) {
				await this.deps.switchHandlerAddon(payer, addonId, true);
			} else {
				await this.deps.billingState.setUnits(payer, addonId, quantity);
			}
			return PLAN_RESULT;
		}
		assertCreditsPath(addonId);
		return this.startWithCredits(payer, quote);
	}

	private async startWithCredits(
		payer: AddonPayer,
		quote: AddonQuote
	): Promise<AddonStartResult> {
		const existing = await this.deps.credits.find(payer, quote.addonId);
		if (existing && creditsSubscriptionLive(existing)) {
			throw conflict(
				"This add-on is already paid with credits",
				"addon_already_on"
			);
		}
		const anchor = this.now();
		const subscription: CreditsSubscription = {
			accountId: payer.accountId,
			addonId: quote.addonId,
			anchor,
			nextChargeAt: addMonthsUtc(anchor, 1),
			paidQuantity: quote.quantity,
			paymentNeededSince: null,
			periodsCharged: 1,
			quantity: quote.quantity,
			serverId: payer.serverId,
			status: "active",
		};
		const result = await this.deps.wallet.debit(
			payer.accountId,
			quote.creditsMonthly,
			creditsChargeKey(subscription, 0),
			`Add-on ${quote.addonId} x${quote.quantity}, first month`
		);
		if (!result.ok) {
			throw insufficientCredits("Not enough credits for the first month");
		}
		await this.deps.credits.save(subscription);
		return {
			chargedCents: quote.creditsMonthly,
			mode: "credits",
			nextChargeAt: subscription.nextChargeAt,
		};
	}

	/**
	 * Changes how many units of a started resource add-on are billed (2 to
	 * 3 databases). Plan: the usage meters bill the new count from now on.
	 * Credits: units above the highest count paid this period cost their
	 * share of the rest of the period now; fewer units are not refunded and
	 * the next renewal charges the new count. Switched add-ons have no
	 * quantity here (400 through the quote, or `pay_mode_unavailable`).
	 */
	async setQuantity(
		payer: AddonPayer,
		addonId: string,
		quantity: number,
		mode: AddonPayMode
	): Promise<AddonStartResult> {
		quoteAddon(addonId, quantity, mode);
		if (mode === "plan") {
			if (addonHandler(addonId)) {
				throw conflict(
					"This add-on is switched on or off, not counted",
					"addon_not_switchable"
				);
			}
			await this.deps.billingState.setUnits(payer, addonId, quantity);
			return PLAN_RESULT;
		}
		assertCreditsPath(addonId);
		const existing = await this.deps.credits.find(payer, addonId);
		if (!(existing && creditsSubscriptionLive(existing))) {
			throw notFound("This add-on is not paid with credits");
		}
		if (existing.status === "payment_needed") {
			throw insufficientCredits(
				"Add credits to pay this add-on before changing it"
			);
		}
		const change = creditsQuantityChange({
			monthlyCents: addonCredits(soldAddon(addonId).price),
			now: this.now(),
			quantity,
			subscription: existing,
		});
		if (change.cents > 0) {
			const result = await this.deps.wallet.debit(
				payer.accountId,
				change.cents,
				change.idempotencyKey,
				`Add-on ${addonId}, now x${quantity}, rest of the month`
			);
			if (!result.ok) {
				throw insufficientCredits("Not enough credits for the added units");
			}
		}
		await this.deps.credits.save(change.next);
		return {
			chargedCents: change.cents,
			mode: "credits",
			nextChargeAt: change.next.nextChargeAt,
		};
	}

	/**
	 * Stops an add-on. Plan: billing stops from now. Credits: no further
	 * charges; the month already paid is not refunded.
	 */
	async stop(
		payer: AddonPayer,
		addonId: string,
		mode: AddonPayMode
	): Promise<void> {
		soldAddon(addonId);
		if (mode === "plan") {
			if (addonHandler(addonId)) {
				await this.deps.switchHandlerAddon(payer, addonId, false);
			} else {
				await this.deps.billingState.setUnits(payer, addonId, 0);
			}
			return;
		}
		const existing = await this.deps.credits.find(payer, addonId);
		if (existing && existing.status !== "removed") {
			await this.deps.credits.save({ ...existing, status: "stopped" });
		}
	}

	/**
	 * One pass of the monthly credits renewal: charges every due add-on for
	 * its whole quantity, marks the unpaid ones "payment needed" and removes
	 * those whose grace period ended (through `onRemoved`). Safe to run
	 * again: each period has its own idempotency key.
	 */
	async renewDue(onRemoved: AddonRemovedHook): Promise<RenewalStep[]> {
		const now = this.now();
		const steps: RenewalStep[] = [];
		for (const subscription of await this.deps.credits.due(now)) {
			const price = addonPrice(subscription.addonId);
			if (!price) {
				continue;
			}
			const monthlyCents = addonCredits(price);
			let step = renewalStep({
				balanceCents: await this.deps.wallet.balance(subscription.accountId),
				monthlyCents,
				now,
				subscription,
			});
			if (step.action === "charge") {
				const result = await this.deps.wallet.debit(
					subscription.accountId,
					step.cents,
					step.idempotencyKey,
					`Add-on ${subscription.addonId} x${subscription.quantity}, month ${step.period + 1}`
				);
				if (!result.ok) {
					// Spent between the balance check and the debit.
					step = renewalStep({
						balanceCents: 0,
						monthlyCents,
						now,
						subscription,
					});
				}
			}
			const next = applyRenewalStep(subscription, step);
			await this.deps.credits.save(next);
			if (step.action === "remove") {
				await onRemoved(next);
			}
			steps.push(step);
		}
		return steps;
	}
}
