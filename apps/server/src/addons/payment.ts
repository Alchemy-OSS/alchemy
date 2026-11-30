import { GameServer } from "@alchemy/db/models/game-server.model";
import {
	type AddonCatalogEntry,
	getCatalogEntry,
} from "@alchemy/shared/addon-catalog";
import {
	ADDON_CREDITS_GRACE_DAYS,
	type AddonPrice,
	addonCredits,
	addonHourlyCents,
	addonPrice,
} from "@alchemy/shared/addon-prices";

import { ApiHttpError, badRequest, conflict, notFound } from "../lib/errors";
import { addonHandler } from "./index";
import type { AddonServerRecord } from "./types";

/**
 * Paying for an add-on (add-ons wave, decision 2): one port, two ways.
 *
 * - "plan": with the server's own billing. The two switched add-ons (Static
 *   IP, extra storage) go through their existing handler path (subscription
 *   checkout or usage meter). A resource add-on (databases and the like)
 *   records how many units are billable on the server record, and the usage
 *   meter bills them like extra storage.
 * - "credits": from the account's wallet, one charge a month. The wallet
 *   lives on another branch (eng/credits-wallet); until it is connected,
 *   {@link NotConnectedWallet} answers `wallet_unavailable`.
 *
 * Whether an add-on may be bought at all (catalog status, trial server,
 * permissions) is the caller's check, done before it calls this port.
 *
 * Static IP and extra storage are paid with the plan only for now: their
 * handlers have no credits path yet, so credits answer
 * `pay_mode_unavailable` for them.
 */

export type AddonPayMode = "credits" | "plan";

/** Who pays and for which server (null for account add-ons). */
export interface AddonPayer {
	accountId: string;
	serverId: string | null;
}

/** What an add-on costs for a quantity, in one way of paying. */
export interface AddonQuote {
	addonId: string;
	/** Credits a month for the whole quantity (1 credit is 1 US cent). */
	creditsMonthly: number;
	/** Price per hour in cents for the whole quantity (usage billing). */
	hourlyCents: number;
	mode: AddonPayMode;
	/** Price a month in cents for the whole quantity. */
	monthlyCents: number;
	quantity: number;
	/** Unit of the quantity ("gb", "database"); absent for on/off add-ons. */
	unit?: string;
}

// ---- the Wallet port ------------------------------------------------------

/** Result of a wallet debit. */
export type WalletDebitResult =
	| { ok: true }
	| { ok: false; reason: "insufficient" };

/**
 * The `Wallet` port of the credits wallet (`balance`, `debit`, `refund`,
 * amounts in cents, 1 credit = 1 cent). The same idempotency key never
 * charges twice. The wallet branch plugs its adapter in here.
 */
export interface Wallet {
	balance: (accountId: string) => Promise<number>;
	debit: (
		accountId: string,
		cents: number,
		idempotencyKey: string,
		reason: string
	) => Promise<WalletDebitResult>;
	refund: (
		accountId: string,
		cents: number,
		idempotencyKey: string,
		reason: string
	) => Promise<void>;
}

function walletUnavailable(): ApiHttpError {
	return new ApiHttpError(
		503,
		"wallet_unavailable",
		"Paying with credits is not available yet"
	);
}

/** The default wallet until the credits wallet is connected: refuses every call. */
export class NotConnectedWallet implements Wallet {
	balance(): Promise<number> {
		return Promise.reject(walletUnavailable());
	}
	debit(): Promise<WalletDebitResult> {
		return Promise.reject(walletUnavailable());
	}
	refund(): Promise<void> {
		return Promise.reject(walletUnavailable());
	}
}

// ---- billable state for "plan" (usage meter) ------------------------------

/**
 * Server record field with the billable units of resource add-ons, one
 * key per add-on id (`{ "database-mysql": 2 }`). Absent: nothing billed.
 * The usage meter reads it through {@link resourceAddonUnits}.
 */
export const ADDON_UNITS_FIELD = "addonUnits";

/** Billable units of a resource add-on on a server record (0: none). */
export function resourceAddonUnits(
	server: AddonServerRecord,
	addonId: string
): number {
	const map = (server as Record<string, unknown>)[ADDON_UNITS_FIELD];
	if (!map || typeof map !== "object") {
		return 0;
	}
	const value = (map as Record<string, unknown>)[addonId];
	return typeof value === "number" && Number.isFinite(value) && value > 0
		? Math.floor(value)
		: 0;
}

/** Where "plan" payment records the units the usage meter bills. */
export interface AddonBillingState {
	setUnits: (
		payer: AddonPayer,
		addonId: string,
		units: number
	) => Promise<void>;
}

function billingStateUnavailable(): ApiHttpError {
	return new ApiHttpError(
		503,
		"addon_billing_unavailable",
		"This add-on cannot be billed with the plan yet"
	);
}

/**
 * Writes the units on the server record. Mongoose drops undeclared paths,
 * so until the server model declares {@link ADDON_UNITS_FIELD} this refuses
 * with `addon_billing_unavailable` instead of selling something it cannot
 * bill. Account add-ons are not billed with a server plan.
 */
export class ServerRecordBillingState implements AddonBillingState {
	private readonly ready: () => boolean;

	constructor(
		ready: () => boolean = () =>
			Boolean(GameServer.schema.path(ADDON_UNITS_FIELD))
	) {
		this.ready = ready;
	}

	async setUnits(
		payer: AddonPayer,
		addonId: string,
		units: number
	): Promise<void> {
		if (!(payer.serverId && this.ready())) {
			throw billingStateUnavailable();
		}
		const path = `${ADDON_UNITS_FIELD}.${addonId}`;
		await GameServer.updateOne(
			{ _id: payer.serverId },
			units > 0 ? { $set: { [path]: units } } : { $unset: { [path]: 1 } }
		).exec();
	}
}

// ---- credits subscriptions ------------------------------------------------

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
						(item.status === "active" || item.status === "payment_needed") &&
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

// ---- renewal rule (pure) --------------------------------------------------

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
	if (subscription.status === "stopped" || subscription.status === "removed") {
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

// ---- the port -------------------------------------------------------------

export interface AddonPaymentDeps {
	billingState: AddonBillingState;
	credits: AddonCreditsStore;
	/** Injected clock (tests). */
	now?: () => Date;
	/**
	 * The existing switch pipeline of a handler add-on (`updateServer()` in
	 * `routes/servers.ts`: permission, checkout, stack apply, activity).
	 */
	switchHandlerAddon: (
		payer: AddonPayer,
		addonId: string,
		on: boolean
	) => Promise<void>;
	wallet: Wallet;
}

/** What happened when an add-on was started. */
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

function catalogEntryOf(addonId: string): {
	entry: AddonCatalogEntry;
	price: AddonPrice;
} {
	const entry = getCatalogEntry(addonId);
	const price = entry && !entry.included ? addonPrice(addonId) : undefined;
	if (!(entry && price)) {
		throw notFound(`Unknown add-on "${addonId}"`);
	}
	return { entry, price };
}

/** Highest quantity the price file allows for one server or account. */
export function addonQuantityLimit(price: AddonPrice): number | null {
	const limits = price.limits ?? {};
	return limits.maxPerServer ?? limits.maxGbPerServer ?? null;
}

/**
 * The price of an add-on for a quantity, in one way of paying. Refuses an
 * unknown or included id (404), a quantity that is not a whole number
 * above zero (400), more than the price file's limit (409 `addon_limit`)
 * and a way of paying the catalog does not name (400).
 */
export function quoteAddon(
	addonId: string,
	quantity: number,
	mode: AddonPayMode
): AddonQuote {
	const { entry, price } = catalogEntryOf(addonId);
	if (!entry.payWith.includes(mode)) {
		throw badRequest(`"${entry.name}" cannot be paid with ${mode}`);
	}
	if (!Number.isInteger(quantity) || quantity < 1) {
		throw badRequest("The quantity must be a whole number of at least 1");
	}
	if (entry.kind === "switch" && quantity !== 1) {
		throw badRequest(`"${entry.name}" is either on or off`);
	}
	const limit = addonQuantityLimit(price);
	if (limit !== null && quantity > limit) {
		throw conflict(
			`"${entry.name}" allows at most ${limit} per server`,
			"addon_limit"
		);
	}
	return {
		addonId,
		creditsMonthly: addonCredits(price) * quantity,
		hourlyCents: addonHourlyCents(price) * quantity,
		mode,
		monthlyCents: price.monthlyCents * quantity,
		quantity,
		...(price.unit ? { unit: price.unit } : {}),
	};
}

/** The `AddonPayment` port: quote, start and stop an add-on in either way. */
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
			return { chargedCents: 0, mode, nextChargeAt: null };
		}
		if (addonHandler(addonId)) {
			// Their handlers bill through the plan only (subscription checkout
			// or usage meter); a credits path there would charge twice.
			throw conflict(
				"This add-on is paid with the plan for now",
				"pay_mode_unavailable"
			);
		}
		return this.startWithCredits(payer, quote);
	}

	private async startWithCredits(
		payer: AddonPayer,
		quote: AddonQuote
	): Promise<AddonStartResult> {
		const existing = await this.deps.credits.find(payer, quote.addonId);
		if (
			existing &&
			(existing.status === "active" || existing.status === "payment_needed")
		) {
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
			`Add-on ${quote.addonId}, first month`
		);
		if (!result.ok) {
			throw new ApiHttpError(
				402,
				"wallet_insufficient",
				"Not enough credits for the first month"
			);
		}
		await this.deps.credits.save(subscription);
		return {
			chargedCents: quote.creditsMonthly,
			mode: "credits",
			nextChargeAt: subscription.nextChargeAt,
		};
	}

	/**
	 * Stops an add-on. Credits mode: no further charges; the month already
	 * paid is not refunded (owner decides, see the report).
	 */
	async stop(
		payer: AddonPayer,
		addonId: string,
		mode: AddonPayMode
	): Promise<void> {
		catalogEntryOf(addonId);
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
	 * One pass of the monthly credits renewal: charges every due add-on,
	 * marks the unpaid ones "payment needed" and removes those whose grace
	 * period ended (through `onRemoved`). Safe to run again: each period has
	 * its own idempotency key. Not scheduled here; see the report for where
	 * the job goes.
	 */
	async renewDue(onRemoved: AddonRemovedHook): Promise<RenewalStep[]> {
		const now = this.now();
		const steps: RenewalStep[] = [];
		for (const subscription of await this.deps.credits.due(now)) {
			const price = addonPrice(subscription.addonId);
			if (!price) {
				continue;
			}
			let step = renewalStep({
				balanceCents: await this.deps.wallet.balance(subscription.accountId),
				monthlyCents: addonCredits(price),
				now,
				subscription,
			});
			if (step.action === "charge") {
				const result = await this.deps.wallet.debit(
					subscription.accountId,
					step.cents,
					step.idempotencyKey,
					`Add-on ${subscription.addonId}, month ${step.period + 1}`
				);
				if (!result.ok) {
					// Spent between the balance check and the debit.
					step = renewalStep({
						balanceCents: 0,
						monthlyCents: addonCredits(price),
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
