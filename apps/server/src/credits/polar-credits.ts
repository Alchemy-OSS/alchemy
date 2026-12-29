import type { AutoTopUpPauseReason } from "@alchemy/shared/credits-top-up";

/**
 * The one door between the credits wallet and Polar (port). Polar holds
 * every credit balance on its `credits` meter; this API never keeps a
 * ledger of its own.
 *
 * The adapter is `./polar-credits-adapter.ts`, wired only when Polar and at
 * least one credit pack product are configured (`./wiring.ts`). Without it
 * the wallet refuses every paid spend with `credits_unavailable` (fail
 * closed). The other implementation is the in-memory fake of the unit tests.
 *
 * Errors: an adapter throws on any failure, with Polar's HTTP status as a
 * numeric `statusCode` when there is one. A 400 or 422 means Polar refused
 * the events themselves (the usage outbox isolates the bad charge and, after
 * repeated refusals, writes it off: `isPayloadRejection`); anything else
 * (no answer, 5xx, 429, 401, 403) is treated as "Polar unreachable" and
 * retried after a backoff.
 */

/** Polar's numbers of one customer on the `credits` meter, in credits. */
export interface PolarCreditsBalance {
	/** `credited_units - consumed_units`; below zero when usage outran the credits. */
	balance: number;
	consumedUnits: number;
	creditedUnits: number;
}

/**
 * One usage event on the `credits` meter, in the shape of the Polar SDK's
 * `EventCreateExternalCustomer` (`events.ingest`), so an adapter passes it
 * through unchanged. `metadata.credits` is what the meter sums.
 */
export interface CreditUsageEvent {
	/** The wallet's account id (Polar external customer id). */
	externalCustomerId: string;
	/** Deterministic per charge: a resend after an unclear failure is skipped by Polar as a duplicate. */
	externalId: string;
	metadata: Record<string, number | string>;
	name: string;
	timestamp: Date;
}

/** One credit pack to buy on the customer's saved payment method. */
export interface TopUpOrderRequest {
	accountId: string;
	/** Id of the top-up, stored on the order so it can be found in Polar. */
	attemptId: string;
	/** Credit pack id from `CREDITS_CONFIG.packs`. */
	packId: string;
	/** What the customer agreed to pay, before tax; a dearer order is refused. */
	priceCents: number;
}

/** One refund of a credit pack order whose money went back. */
export interface PackRefund {
	/** US cents, before tax. */
	amountCents: number;
	at: Date;
	/** Polar already removed the whole pack's credits with this refund. */
	creditsRevoked: boolean;
	id: string;
}

export type TopUpOrder =
	| { orderId: string; status: "created" }
	| { reason: AutoTopUpPauseReason; status: "refused" };

export type TopUpCharge =
	/** The order is paid and Polar granted its credits. */
	| { status: "paid" }
	/** Polar has not decided yet; read the order again later. */
	| { status: "pending" }
	/** Nothing was charged. Never retried without the customer. */
	| { reason: AutoTopUpPauseReason; status: "refused" };

export type TopUpOrderState = "draft" | "paid" | "pending" | "void";

/**
 * Orders charged on a saved payment method (Polar's off-session charges),
 * for auto top-up. A draft order charges nothing; `chargeOrder` does, at
 * most once per order, so a retry always names the order it already made.
 * Each method throws when Polar's answer is unclear.
 */
export interface PolarTopUps {
	chargeOrder: (orderId: string) => Promise<TopUpCharge>;
	createOrder: (request: TopUpOrderRequest) => Promise<TopUpOrder>;
	orderState: (orderId: string) => Promise<TopUpOrderState>;
}

export interface PolarCredits {
	/**
	 * Credit units back to a customer (refund of a charge), through Polar's
	 * manual credit with `externalId`, so a retry never credits twice.
	 * `units` is a whole number of credits.
	 */
	creditRefund: (
		accountId: string,
		units: number,
		externalId: string
	) => Promise<void>;
	/** Send usage events to the `credits` meter (at most a few hundred per call). */
	ingestCharges: (events: readonly CreditUsageEvent[]) => Promise<void>;
	/** The refunds of one order that succeeded. */
	packRefunds: (orderId: string) => Promise<PackRefund[]>;
	/**
	 * The customer's numbers on the `credits` meter. A customer Polar does
	 * not know yet (never bought anything) reads as all zeros.
	 */
	readBalance: (accountId: string) => Promise<PolarCreditsBalance>;
}
