import { notFound } from "../lib/errors";

/** Result of a wallet debit. */
export type WalletDebitResult =
	| { ok: true }
	| { ok: false; reason: "insufficient" };

/**
 * The `Wallet` port of the credits wallet (`balance`, `debit`, `refund`,
 * amounts in cents, 1 credit = 1 cent). The same idempotency key never
 * charges twice. The wallet branch (eng/credits-wallet) plugs its adapter
 * in here.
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

/**
 * Paying with credits is hidden until a wallet is connected
 * (`PAY_WITH_STATUS` in `@alchemy/shared/addon-catalog`): a call that
 * reaches the wallet anyway answers 404 like an unknown route.
 */
function walletUnavailable() {
	return notFound("Paying with credits is not offered");
}

/** The default wallet until the credits wallet is connected: refuses every call (404). */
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
