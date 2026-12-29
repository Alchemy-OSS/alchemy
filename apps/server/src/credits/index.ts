import { hostname } from "node:os";

import {
	acquirePlatformLock,
	releasePlatformLock,
} from "@alchemy/db/models/platform-lock.model";
import {
	CREDITS_CONFIG,
	type CreditsConfig,
} from "@alchemy/shared/credits-config";

import {
	mongoUnpaidInvoices,
	type UnpaidInvoicePort,
} from "../billing/account-unpaid";
import type { Wallet } from "../billing/wallet-port";
import type { OpsEvent } from "../services/platform-watchdog";
import { AiGate } from "./ai-gate";
import { aiHoldMc } from "./ai-pricing";
import { AutoTopUp } from "./auto-top-up";
import type { AutoTopUpStore } from "./auto-top-up-store";
import { MongoAutoTopUpStore } from "./auto-top-up-store-mongo";
import type { DailySpendStore } from "./daily-spend-store";
import { MongoDailySpendStore } from "./daily-spend-store-mongo";
import { creditsUnavailable } from "./errors";
import { CreditPackRefunds } from "./pack-refunds";
import { CreditPackSales, type CreditPackSalesOptions } from "./packs";
import type { PolarCredits, PolarTopUps } from "./polar-credits";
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
	/** Auto top-up on the customer's saved payment method. */
	autoTopUp: AutoTopUp;
	config: CreditsConfig;
	/** Usage outbox loop; null when nothing can be charged (billing off or no Polar port). */
	outbox: CreditsOutbox | null;
	/** Takes back the credits of refunded packs; null like `outbox`. */
	packRefunds: CreditPackRefunds | null;
	/** The credit packs on sale and their checkout. */
	packs: CreditPackSales;
	wallet: CreditsWallet;
	/** The agent purchases `Wallet` port. */
	walletPort: Wallet;
}

export interface CreditsServicesOptions {
	/** One-off operator alert (mail and ops webhook). */
	alert: (event: OpsEvent) => Promise<void>;
	/** Defaults to MongoDB. */
	autoTopUps?: AutoTopUpStore;
	/** False with `BILLING_MODE=disabled`. */
	billingEnabled: boolean;
	/** Polar's checkouts; without them no credit pack is offered. */
	checkouts?: CreditPackSalesOptions["polar"];
	config?: CreditsConfig;
	/** Defaults to MongoDB. */
	dailySpend?: DailySpendStore;
	/** Defaults to MongoDB. */
	invoices?: UnpaidInvoicePort;
	/** Defaults to the `platform_locks` lease. */
	lease?: OutboxLease;
	now?: () => Date;
	/**
	 * Polar's credits port. Null when none is configured: with billing on,
	 * every paid AI answer and charge is refused with `credits_unavailable`.
	 */
	polar: PolarCredits | null;
	/** `POLAR_PRODUCTS`: a credit pack without a product is not offered. */
	products?: Readonly<Record<string, string>>;
	/** Defaults to MongoDB. */
	store?: WalletStore;
	/** Page a customer returns to after buying a pack. */
	successUrl?: string;
	/** Null or missing: this site offers no auto top-up. */
	topUps?: PolarTopUps | null;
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
	const invoices = options.invoices ?? mongoUnpaidInvoices;
	const store = options.store ?? new MongoWalletStore();
	const packs = new CreditPackSales({
		billingEnabled: options.billingEnabled,
		config,
		invoices,
		polar: options.checkouts ?? null,
		products: options.products ?? {},
		successUrl: options.successUrl ?? "",
	});
	const { polar } = options;
	const autoTopUp: AutoTopUp = new AutoTopUp({
		config,
		creditedUnits: async (accountId) => {
			if (!polar) {
				throw creditsUnavailable();
			}
			return (await polar.readBalance(accountId)).creditedUnits;
		},
		invoices,
		now: options.now,
		offered: () => packs.offered(),
		refreshWallet: (accountId) => wallet.refresh(accountId),
		store: options.autoTopUps ?? new MongoAutoTopUpStore(),
		topUps: options.billingEnabled && polar ? (options.topUps ?? null) : null,
		wallets: store,
	});
	const wallet: CreditsWallet = new CreditsWallet({
		aiHoldMc: aiHoldMc(config),
		billingEnabled: options.billingEnabled,
		now: options.now,
		onBalanceRead: autoTopUp.available
			? (accountId) => autoTopUp.start(accountId)
			: undefined,
		polar,
		store,
	});
	const outbox =
		options.billingEnabled && polar
			? new CreditsOutbox({
					alert: options.alert,
					lease: options.lease ?? platformOutboxLease(),
					polar,
					store,
				})
			: null;
	const packRefunds =
		options.billingEnabled && polar
			? new CreditPackRefunds({
					autoTopUp,
					polar,
					refreshWallet: (accountId) => wallet.refresh(accountId),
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
		autoTopUp,
		config,
		outbox,
		packRefunds,
		packs,
		wallet,
		walletPort: new CreditsWalletAdapter(wallet, options.now),
	};
}
