import type { AutoTopUpPauseReason } from "@alchemy/shared/credits-top-up";

/**
 * Settings and running top-up of one account, and the port of their store.
 * The store's conditional writes carry the money rules: at most one top-up
 * per account at a time, its price counted against the monthly cap before
 * anything is charged, and no charge once the consent it was started under
 * is gone.
 */

/** One top-up that is running. */
export interface TopUpAttempt {
	/** The consent it was started under. */
	consentAt: Date;
	/** Credits Polar had ever credited to the account before it. */
	creditedUnits: number;
	id: string;
	/** Polar's draft order; null until it is created. */
	orderId: string | null;
	packId: string;
	priceCents: number;
	/** When this process took it on; a new value takes it away from the last one. */
	startedAt: Date;
}

export interface AutoTopUpSettings {
	/** When the customer agreed to be charged; null while auto top-up is off. */
	consentAt: Date | null;
	enabled: boolean;
	monthlyCapCents: number;
	packId: string;
	thresholdCredits: number;
}

export interface AutoTopUpRecord extends AutoTopUpSettings {
	accountId: string;
	attempt: TopUpAttempt | null;
	/** `creditedUnits` of the last paid top-up; null before the first one. */
	creditedBefore: number | null;
	lastTopUpAt: Date | null;
	/** UTC month of `spentCents`; empty before the first top-up. */
	month: string;
	pausedReason: AutoTopUpPauseReason | null;
	/** US cents charged in `month`, with the price of a running top-up. */
	spentCents: number;
}

export interface AutoTopUpStore {
	/**
	 * Start `attempt` and set the month's spending to `spentCents` (its price
	 * included). False when a top-up is already running, or anything the
	 * decision was made on changed since `read`.
	 */
	claim: (
		read: AutoTopUpRecord,
		attempt: TopUpAttempt,
		month: string,
		spentCents: number
	) => Promise<boolean>;
	get: (accountId: string) => Promise<AutoTopUpRecord | null>;
	/** The top-up was charged: end it and keep its price in the month. */
	markPaid: (
		accountId: string,
		attempt: TopUpAttempt,
		at: Date
	) => Promise<boolean>;
	/**
	 * Pause auto top-up that was agreed to at or before `agreedBefore`. A
	 * later consent stays, so an old event sent again cannot pause it.
	 */
	pause: (
		accountId: string,
		reason: AutoTopUpPauseReason,
		agreedBefore: Date
	) => Promise<void>;
	/**
	 * Nothing was charged: end the top-up, take its price out of the month and
	 * pause with `reason` (null: do not pause). Only by the attempt's holder.
	 */
	release: (
		accountId: string,
		attempt: TopUpAttempt,
		reason: AutoTopUpPauseReason | null
	) => Promise<boolean>;
	/**
	 * Remember the attempt's draft order. False (then it must not be charged)
	 * when the customer changed or ended their consent, auto top-up was
	 * paused, or another process holds the attempt.
	 */
	saveOrder: (
		accountId: string,
		attempt: TopUpAttempt,
		orderId: string
	) => Promise<boolean>;
	/** Save the customer's settings and end a pause. */
	saveSettings: (
		accountId: string,
		settings: AutoTopUpSettings
	) => Promise<void>;
	/** Take on an attempt whose process stopped. False when another one did. */
	takeOver: (
		accountId: string,
		attempt: TopUpAttempt,
		startedAt: Date
	) => Promise<boolean>;
}
