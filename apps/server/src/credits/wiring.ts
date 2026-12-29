import type { PolarWebhookHandlers } from "@alchemy/auth";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { PolarHttp, type PolarHttpFetch } from "@alchemy/auth/lib/polar-http";
import { CREDITS_CONFIG } from "@alchemy/shared/credits-config";

import type { AppConfig } from "../config";
import type { OpsEvent } from "../services/platform-watchdog";
import { type CreditsServices, createCreditsServices } from "./index";
import {
	creditPacksByProduct,
	packsWithProduct,
	withCreditPackWebhooks,
} from "./packs";
import type { PolarCredits, PolarTopUps } from "./polar-credits";
import {
	PolarCreditsAdapter,
	PolarTopUpsAdapter,
} from "./polar-credits-adapter";

type PolarCreditsConfig = Pick<
	AppConfig,
	"polarAccessToken" | "polarProducts" | "polarServer"
>;

/**
 * Polar's side of the wallet, or null while credits are not set up: no
 * Polar token, or no credit pack product in `POLAR_PRODUCTS`. Without it the
 * wallet refuses every paid spend and Polar is never asked for a balance.
 */
export function polarCreditsFor(
	config: PolarCreditsConfig,
	polar: Pick<PolarClient, "events"> | null,
	fetcher?: PolarHttpFetch
): { credits: PolarCredits; topUps: PolarTopUps } | null {
	const { polarAccessToken, polarProducts, polarServer } = config;
	if (
		!(polar && polarAccessToken) ||
		packsWithProduct(CREDITS_CONFIG, polarProducts).length === 0
	) {
		return null;
	}
	const http = new PolarHttp({
		accessToken: polarAccessToken,
		fetcher,
		server: polarServer,
	});
	return {
		credits: new PolarCreditsAdapter({ events: polar.events, http }),
		topUps: new PolarTopUpsAdapter({ http, products: polarProducts }),
	};
}

export interface CreditsWiring {
	alert: (event: OpsEvent) => Promise<void>;
	config: AppConfig;
	/** The platform's Polar client; null without a token. */
	polar: PolarClient | null;
}

/** The credits wallet as the server runs it. */
export function creditsFor({
	alert,
	config,
	polar,
}: CreditsWiring): CreditsServices {
	const ports = polarCreditsFor(config, polar);
	return createCreditsServices({
		alert,
		billingEnabled: config.billingMode !== "disabled",
		checkouts: ports ? polar : null,
		polar: ports?.credits ?? null,
		products: config.polarProducts,
		successUrl: `${config.publicWebUrl}/account/wallet?credits=added`,
		// Off unless the operator turned it on: Polar must allow it first.
		topUps: config.creditsAutoTopUp ? (ports?.topUps ?? null) : null,
	});
}

/**
 * The Polar webhooks with paid and refunded credit packs read into the
 * wallet. `credits` answers null only before the wallet is built.
 */
export function creditPackWebhooksFor(
	config: Pick<AppConfig, "polarProducts">,
	handlers: PolarWebhookHandlers,
	credits: () => Pick<CreditsServices, "packRefunds" | "wallet"> | null
): PolarWebhookHandlers {
	const packs = creditPacksByProduct(CREDITS_CONFIG, config.polarProducts);
	if (packs.size === 0) {
		return handlers;
	}
	return withCreditPackWebhooks(handlers, {
		packs,
		refresh: async (accountId) => await credits()?.wallet.refresh(accountId),
		takeBack: async (refunded) => {
			const refunds = credits()?.packRefunds;
			if (!refunds) {
				throw new Error("The credits wallet has no Polar connection");
			}
			await refunds.takeBack(refunded);
		},
	});
}
