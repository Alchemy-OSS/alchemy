/**
 * The `Wallet` port of agent purchases (tasks/agent-first.md, agent
 * purchases point 2): what a purchase needs from the credits wallet.
 * Amounts are whole US cents, which are also whole credits (1 credit =
 * 1 cent). The credits wallet implements it in `credits/wallet-adapter.ts`
 * over Polar's balance: `balance` is the spendable amount, `debit` charges
 * at once (sent to Polar's meter by the usage outbox), `refund` is a Polar
 * manual credit keyed by the idempotency key.
 */

/** Why a debit did not happen. */
export type WalletDebitRefusal =
	/** Not enough spendable credits, or Polar's balance is below zero. */
	| "wallet_insufficient"
	/** The balance cannot be read from Polar now (or no Polar connection is set up). */
	| "credits_unavailable"
	/** `BILLING_MODE=disabled`: nothing is charged on this site. */
	| "billing_disabled";

export type WalletDebitResult =
	/** `duplicate`: this idempotency key was charged before; nothing was charged again. */
	{ duplicate: boolean; ok: true } | { code: WalletDebitRefusal; ok: false };

export type WalletRefundResult =
	| { ok: true }
	| { code: Exclude<WalletDebitRefusal, "wallet_insufficient">; ok: false };

export interface Wallet {
	/** Whole cents the account may spend now; null when unknown (billing off, Polar unreadable). */
	balance: (accountId: string) => Promise<number | null>;
	/**
	 * Charge `cents` once per `idempotencyKey` (per account). `reason` is
	 * shown to the person on the charge.
	 */
	debit: (
		accountId: string,
		cents: number,
		idempotencyKey: string,
		reason: string
	) => Promise<WalletDebitResult>;
	/**
	 * Give `cents` back once per `idempotencyKey` (per account). `reason` is
	 * written to the server log with the refund.
	 */
	refund: (
		accountId: string,
		cents: number,
		idempotencyKey: string,
		reason: string
	) => Promise<WalletRefundResult>;
}
