/**
 * The one door between the credits wallet and Polar (port). Polar holds
 * every credit balance on its `credits` meter; this API never keeps a
 * ledger of its own.
 *
 * The real adapter (typed HTTP client with the existing Polar token) is
 * built separately; until it is wired, the server passes no adapter and the
 * wallet refuses every paid spend with `credits_unavailable` (fail closed).
 * The only other implementation is the in-memory fake of the unit tests.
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

/** Why a top-up did not add credits. */
export type TopUpRefusal =
	/** Polar has not enabled charging a saved card for the organisation (403). */
	| "not_enabled_by_polar"
	/** The site runs against live Polar and the operator has not allowed auto top-up. */
	| "production_not_enabled"
	/** Card declined, no saved card, or the bank wants a confirmation (402). Never retried in a loop. */
	| "payment_failed"
	/** The monthly cap of auto top-up would be passed. */
	| "cap_reached";

export interface TopUpRequest {
	accountId: string;
	/** Deterministic per account and trigger, so concurrent triggers and retries buy once. */
	idempotencyKey: string;
	/** Credit pack id from `CREDITS_CONFIG.packs`. */
	packId: string;
	/** What triggered it, for the order description. */
	reason: "low_balance" | "negative_balance";
}

export type TopUpResult =
	| { orderId: string; status: "paid" }
	| { reason: TopUpRefusal; status: "refused" };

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
	/**
	 * The customer's numbers on the `credits` meter. A customer Polar does
	 * not know yet (never bought anything) reads as all zeros.
	 */
	readBalance: (accountId: string) => Promise<PolarCreditsBalance>;
	/** Buy one credit pack on the saved card (auto top-up). */
	startTopUp: (request: TopUpRequest) => Promise<TopUpResult>;
}
