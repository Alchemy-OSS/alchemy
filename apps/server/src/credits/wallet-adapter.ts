import { creditsToMillicredits } from "@alchemy/shared/credits";

import type {
	Wallet,
	WalletDebitRefusal,
	WalletDebitResult,
	WalletRefundResult,
} from "../billing/wallet-port";
import { ApiHttpError } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import type { CreditsWallet } from "./wallet";

const log = createLogger("credits.wallet-port");

function assertWholeCents(cents: number): void {
	if (!(Number.isInteger(cents) && cents > 0)) {
		throw new RangeError(`cents must be a whole number above 0 (got ${cents})`);
	}
}

/** The refusal code of a wallet error, or null when it is not a wallet refusal. */
function refusalOf(error: unknown): WalletDebitRefusal | null {
	if (!(error instanceof ApiHttpError)) {
		return null;
	}
	if (error.code === "credits_empty") {
		return "wallet_insufficient";
	}
	return error.code === "credits_unavailable" ? "credits_unavailable" : null;
}

/** The agent purchases `Wallet` port over the credits wallet (Polar's balance). */
export class CreditsWalletAdapter implements Wallet {
	private readonly now: () => Date;
	private readonly wallet: CreditsWallet;

	constructor(wallet: CreditsWallet, now: () => Date = () => new Date()) {
		this.now = now;
		this.wallet = wallet;
	}

	async balance(accountId: string): Promise<number | null> {
		if (!this.wallet.billingEnabled) {
			return null;
		}
		const view = await this.wallet.view(accountId);
		return view.spendableCredits === null
			? null
			: Math.floor(view.spendableCredits);
	}

	async debit(
		accountId: string,
		cents: number,
		idempotencyKey: string,
		reason: string
	): Promise<WalletDebitResult> {
		assertWholeCents(cents);
		if (!this.wallet.billingEnabled) {
			return { code: "billing_disabled", ok: false };
		}
		try {
			const outcome = await this.wallet.debit(accountId, {
				amount: creditsToMillicredits(cents),
				at: this.now(),
				id: `purchase:${accountId}:${idempotencyKey}`,
				kind: "purchase",
				label: reason,
				serverId: null,
			});
			return { duplicate: outcome === "duplicate", ok: true };
		} catch (error) {
			const code = refusalOf(error);
			if (code) {
				return { code, ok: false };
			}
			throw error;
		}
	}

	async refund(
		accountId: string,
		cents: number,
		idempotencyKey: string,
		reason: string
	): Promise<WalletRefundResult> {
		assertWholeCents(cents);
		if (!this.wallet.billingEnabled) {
			return { code: "billing_disabled", ok: false };
		}
		try {
			await this.wallet.refund(
				accountId,
				cents,
				`refund:${accountId}:${idempotencyKey}`
			);
		} catch (error) {
			// Not granted; the same key can be retried (Polar grants once per id).
			log.warn("wallet refund failed", {
				accountId,
				cents,
				error: errorMessage(error),
				idempotencyKey,
			});
			return { code: "credits_unavailable", ok: false };
		}
		log.info("wallet refund", { accountId, cents, idempotencyKey, reason });
		return { ok: true };
	}
}
