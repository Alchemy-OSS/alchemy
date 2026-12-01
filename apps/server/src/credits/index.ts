import { hostname } from "node:os";

import {
	acquirePlatformLock,
	releasePlatformLock,
} from "@alchemy/db/models/platform-lock.model";
import {
	CREDITS_CONFIG,
	type CreditsConfig,
} from "@alchemy/shared/credits-config";

import type { Wallet } from "../billing/wallet-port";
import type { OpsEvent } from "../services/platform-watchdog";
import { AiGate } from "./ai-gate";
import { aiHoldMc } from "./ai-pricing";
import type { DailySpendStore } from "./daily-spend-store";
import { MongoDailySpendStore } from "./daily-spend-store-mongo";
import type { PolarCredits } from "./polar-credits";
import {
	CREDITS_OUTBOX_LEASE_MS,
	CREDITS_OUTBOX_LOCK,
	CreditsOutbox,
	type OutboxLease,
} from "./usage-outbox";
import { CreditsWallet } from "./wallet";
import { CreditsWalletAdapter } from "./wallet-adapter";
import type { WalletStore } from "./wallet-store";
import { MongoWalletStore } from "./wallet-store-mongo";

/** The credits wallet as the routes and loops use it (`AppDeps.credits`). */
export interface CreditsServices {
	/** Gate of every AI answer (price, daily cap, wallet hold). */
	ai: AiGate;
	config: CreditsConfig;
	/** Usage outbox loop; null when nothing can be charged (billing off or no Polar port). */
	outbox: CreditsOutbox | null;
	wallet: CreditsWallet;
	/** The agent purchases `Wallet` port. */
	walletPort: Wallet;
}

export interface CreditsServicesOptions {
	/** One-off operator alert (mail and ops webhook). */
	alert: (event: OpsEvent) => Promise<void>;
	/** False with `BILLING_MODE=disabled`. */
	billingEnabled: boolean;
	config?: CreditsConfig;
	/** Defaults to MongoDB. */
	dailySpend?: DailySpendStore;
	/** Defaults to the `platform_locks` lease. */
	lease?: OutboxLease;
	now?: () => Date;
	/**
	 * Polar's credits port. Null when none is configured: with billing on,
	 * every paid AI answer and charge is refused with `credits_unavailable`.
	 */
	polar: PolarCredits | null;
	/** Defaults to MongoDB. */
	store?: WalletStore;
}

/** The outbox lease on `platform_locks`, held by this process. */
export function platformOutboxLease(): OutboxLease {
	const holder = `${hostname()}:${process.pid}:credits`;
	return {
		acquire: (now) =>
			acquirePlatformLock(
				CREDITS_OUTBOX_LOCK,
				holder,
				CREDITS_OUTBOX_LEASE_MS,
				now
			),
		release: () => releasePlatformLock(CREDITS_OUTBOX_LOCK, holder),
	};
}

export function createCreditsServices(
	options: CreditsServicesOptions
): CreditsServices {
	const config = options.config ?? CREDITS_CONFIG;
	const store = options.store ?? new MongoWalletStore();
	const wallet = new CreditsWallet({
		aiHoldMc: aiHoldMc(config),
		billingEnabled: options.billingEnabled,
		now: options.now,
		polar: options.polar,
		store,
	});
	const outbox =
		options.billingEnabled && options.polar
			? new CreditsOutbox({
					alert: options.alert,
					lease: options.lease ?? platformOutboxLease(),
					polar: options.polar,
					store,
				})
			: null;
	return {
		ai: new AiGate({
			alert: options.alert,
			config,
			dailySpend: options.dailySpend ?? new MongoDailySpendStore(),
			now: options.now,
			wallet,
		}),
		config,
		outbox,
		wallet,
		walletPort: new CreditsWalletAdapter(wallet, options.now),
	};
}
