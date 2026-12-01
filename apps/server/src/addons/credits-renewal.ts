import { ADDON_CREDITS_GRACE_DAYS } from "@alchemy/shared/addon-prices";

import type { AddonPayer } from "./quote";

/**
 * Credit-paid add-ons: one charge a month from the account's wallet. The
 * store port, an in-memory store, and the renewal rule as pure functions.
 */

export type CreditsSubscriptionStatus =
	| "active"
	| "payment_needed"
	| "removed"
	| "stopped";

/** A credit-paid add-on: charged once a month from the wallet. */
export interface CreditsSubscription {
	accountId: string;
	addonId: string;
	/** First period start; every next charge falls on the same day of the month. */
	anchor: Date;
	/** Next charge (end of the paid period). */
	nextChargeAt: Date;
	/**
	 * Highest quantity paid for the current period (absent: `quantity`).
	 * Units added above it are charged for the rest of the period; units
	 * removed are not refunded, so adding them back in the same period is
	 * already paid.
	 */
	paidQuantity?: number;
	/** When a renewal first found too few credits (null when paid). */
	paymentNeededSince: Date | null;
	/** Periods charged so far (the first one at start). */
	periodsCharged: number;
	quantity: number;
	serverId: string | null;
	status: CreditsSubscriptionStatus;
}

/** Where credit-paid add-ons are kept (the renewal job lists the due ones). */
export interface AddonCreditsStore {
	/** Active and payment-needed subscriptions due at `now`. */
	due: (now: Date) => Promise<CreditsSubscription[]>;
	find: (
		payer: AddonPayer,
		addonId: string
	) => Promise<CreditsSubscription | null>;
	save: (subscription: CreditsSubscription) => Promise<void>;
}

/** Whether a subscription is still charged (active or waiting for credits). */
export function creditsSubscriptionLive(
	subscription: Pick<CreditsSubscription, "status">
): boolean {
	return (
		subscription.status === "active" || subscription.status === "payment_needed"
	);
}

/** In-memory store (tests and the simulated preview; lost on restart). */
export class MemoryAddonCreditsStore implements AddonCreditsStore {
	private readonly items = new Map<string, CreditsSubscription>();

	private static key(payer: AddonPayer, addonId: string): string {
		return `${payer.accountId}:${payer.serverId ?? "-"}:${addonId}`;
	}

	due(now: Date): Promise<CreditsSubscription[]> {
		return Promise.resolve(
			[...this.items.values()]
				.filter(
					(item) =>
						creditsSubscriptionLive(item) &&
						item.nextChargeAt.getTime() <= now.getTime()
				)
				.map((item) => ({ ...item }))
		);
	}

	find(
		payer: AddonPayer,
		addonId: string
	): Promise<CreditsSubscription | null> {
		const item = this.items.get(MemoryAddonCreditsStore.key(payer, addonId));
		return Promise.resolve(item ? { ...item } : null);
	}

	save(subscription: CreditsSubscription): Promise<void> {
		this.items.set(
			MemoryAddonCreditsStore.key(subscription, subscription.addonId),
			{ ...subscription }
		);
		return Promise.resolve();
	}
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The charge date `months` months after `anchor`, in UTC, on the anchor's
 * day of the month or the last day of a shorter month (31 Jan, 28 Feb,
 * 31 Mar).
 */
export function addMonthsUtc(anchor: Date, months: number): Date {
	const year = anchor.getUTCFullYear();
	const month = anchor.getUTCMonth() + months;
	const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
	return new Date(
		Date.UTC(
			year,
			month,
			Math.min(anchor.getUTCDate(), lastDay),
			anchor.getUTCHours(),
			anchor.getUTCMinutes(),
			anchor.getUTCSeconds(),
			anchor.getUTCMilliseconds()
		)
	);
}

/** Idempotency key of one period's charge (the same period never charges twice). */
export function creditsChargeKey(
	subscription: Pick<
		CreditsSubscription,
		"accountId" | "addonId" | "anchor" | "serverId"
	>,
	period: number
): string {
	return [
		"addon",
		subscription.addonId,
		subscription.serverId ?? subscription.accountId,
		subscription.anchor.toISOString(),
		String(period),
	].join(":");
}

/** Highest quantity paid for the current period. */
export function paidQuantityOf(
	subscription: Pick<CreditsSubscription, "paidQuantity" | "quantity">
): number {
	return subscription.paidQuantity ?? subscription.quantity;
}

/** What a quantity change of a credit-paid add-on costs now. */
export interface CreditsQuantityChange {
	/** Credits charged now (0 when no unit above the paid ones is added). */
	cents: number;
	/** Idempotency key of the charge (one per paid level and period). */
	idempotencyKey: string;
	/** The subscription after the change. */
	next: CreditsSubscription;
}

/**
 * A quantity change of a live credit-paid add-on at `now`. Units above the
 * highest quantity already paid this period cost their monthly price for
 * the share of the period that is left, rounded up to a whole credit.
 * Fewer units cost nothing now and are not refunded; the next renewal
 * charges the new quantity.
 */
export function creditsQuantityChange(input: {
	monthlyCents: number;
	now: Date;
	quantity: number;
	subscription: CreditsSubscription;
}): CreditsQuantityChange {
	const { monthlyCents, now, quantity, subscription } = input;
	const paid = paidQuantityOf(subscription);
	const added = Math.max(0, quantity - paid);
	const periodStart = addMonthsUtc(
		subscription.anchor,
		Math.max(0, subscription.periodsCharged - 1)
	);
	const periodMs = subscription.nextChargeAt.getTime() - periodStart.getTime();
	const leftMs = Math.min(
		periodMs,
		Math.max(0, subscription.nextChargeAt.getTime() - now.getTime())
	);
	const cents =
		added > 0 && periodMs > 0
			? Math.ceil((monthlyCents * added * leftMs) / periodMs)
			: 0;
	const paidQuantity = Math.max(paid, quantity);
	return {
		cents,
		idempotencyKey: `${creditsChargeKey(subscription, subscription.periodsCharged - 1)}:units:${paidQuantity}`,
		next: { ...subscription, paidQuantity, quantity },
	};
}

export type RenewalStep =
	/** Nothing to do (stopped or removed). */
	| { action: "none" }
	/** Not due yet. */
	| { action: "wait"; at: Date }
	/** Charge the period that starts at `periodStart`. */
	| {
			action: "charge";
			cents: number;
			idempotencyKey: string;
			nextChargeAt: Date;
			period: number;
			periodStart: Date;
	  }
	/**
	 * Too few credits: the add-on shows "payment needed" and keeps its data
	 * until `graceEndsAt`.
	 */
	| { action: "payment_needed"; graceEndsAt: Date; since: Date }
	/** The grace period ended unpaid: switch the add-on off and remove it. */
	| { action: "remove" };

/**
 * The monthly renewal of a credit-paid add-on at `now`, as a pure
 * decision. The price is read from the price file at each renewal, so a
 * price change applies from the next period. A period is charged from its
 * due date, also when the credits arrive during the grace period (the
 * add-on and its data were kept).
 */
export function renewalStep(input: {
	balanceCents: number;
	graceDays?: number;
	monthlyCents: number;
	now: Date;
	subscription: CreditsSubscription;
}): RenewalStep {
	const { balanceCents, monthlyCents, now, subscription } = input;
	const graceDays = input.graceDays ?? ADDON_CREDITS_GRACE_DAYS;
	if (!creditsSubscriptionLive(subscription)) {
		return { action: "none" };
	}
	if (now.getTime() < subscription.nextChargeAt.getTime()) {
		return { action: "wait", at: subscription.nextChargeAt };
	}
	const cents = monthlyCents * subscription.quantity;
	if (balanceCents >= cents) {
		const period = subscription.periodsCharged;
		return {
			action: "charge",
			cents,
			idempotencyKey: creditsChargeKey(subscription, period),
			nextChargeAt: addMonthsUtc(subscription.anchor, period + 1),
			period,
			periodStart: subscription.nextChargeAt,
		};
	}
	const since = subscription.paymentNeededSince ?? now;
	const graceEndsAt = new Date(since.getTime() + graceDays * DAY_MS);
	if (now.getTime() >= graceEndsAt.getTime()) {
		return { action: "remove" };
	}
	return { action: "payment_needed", graceEndsAt, since };
}

/** The subscription after a renewal step was carried out. */
export function applyRenewalStep(
	subscription: CreditsSubscription,
	step: RenewalStep
): CreditsSubscription {
	switch (step.action) {
		case "charge":
			return {
				...subscription,
				nextChargeAt: step.nextChargeAt,
				paidQuantity: subscription.quantity,
				paymentNeededSince: null,
				periodsCharged: step.period + 1,
				status: "active",
			};
		case "payment_needed":
			return {
				...subscription,
				paymentNeededSince: step.since,
				status: "payment_needed",
			};
		case "remove":
			return { ...subscription, status: "removed" };
		default:
			return subscription;
	}
}
