import type { PolarClient } from "@alchemy/auth/lib/payments";

import type { AppConfig } from "../config";
import { serverBrand } from "../lib/brand";
import type { EmailTransport } from "../lib/email";
import { logActivity } from "../services/activity";
import type { CapacityGauge } from "../services/capacity-gauge";
import { sendOpsEvent } from "../services/platform-watchdog";
import type { AppDeps } from "../types";
import {
	AzurePriceWatch,
	fetchAzureVmPrices,
	mongoAzureCheckStore,
} from "./azure-watch";
import type { PriceWatchPolar } from "./follow-up";
import { PriceWatch } from "./job";
import { mongoNoticeStore } from "./notice-store";
import {
	type CatalogIds,
	mongoCatalogIds,
	polarCatalogApi,
} from "./polar-sync";
import { gatePolarWrites } from "./polar-write";
import { fetchEcbRate, fetchHetznerPricing } from "./sources";
import { mongoPriceWatchStore } from "./store";
import { mongoSubscriptions } from "./subscribers";

/**
 * Polar as the price watch gets it (null: no access token). Security PW2:
 * without `write` (`PRICE_WATCH_POLAR_WRITE=1`) every write is refused in
 * `gatePolarWrites`, before it reaches the SDK.
 */
export function priceWatchPolar(
	polar: PolarClient | null,
	write: boolean,
	ids: CatalogIds = mongoCatalogIds
): PriceWatchPolar | null {
	return polar
		? { api: gatePolarWrites(polarCatalogApi(polar), write), ids, write }
		: null;
}

/**
 * Whether the read-only Azure check runs: where customers buy servers on
 * Azure (`SERVER_CLOUD=azure`), and wherever the Hetzner watch does not
 * apply (the local simulator, which the live site runs while it sells
 * Azure sizes). It reads only public prices, so it needs no credentials.
 */
export function azureCheckApplies(
	config: Pick<AppConfig, "serverCloud">,
	hetznerApplies: boolean
): boolean {
	return config.serverCloud === "azure" || !hetznerApplies;
}

/**
 * The price watch of the API, on MongoDB, the shared Hetzner reader and
 * budget, the ECB rates, Polar and the operator alert path. The Hetzner
 * part applies only where real Hetzner billing does (driver `alchemy`
 * with a token); elsewhere the seed prices stay in use and the read-only
 * Azure check ({@link azureCheckApplies}) gives the status.
 */
export function createPriceWatch(deps: {
	capacity: Pick<CapacityGauge, "emailOperators">;
	config: AppConfig;
	email: EmailTransport | null;
	hetzner: AppDeps["hetzner"];
	polar: PolarClient | null;
}): PriceWatch {
	const { config, hetzner } = deps;
	const applicable = config.provisionerDriver === "alchemy" && hetzner !== null;
	const alert = (event: { key: string; message: string; title: string }) =>
		sendOpsEvent(
			{
				config,
				emailOperators: (subject, text) =>
					deps.capacity.emailOperators(subject, text),
			},
			event
		);
	return new PriceWatch({
		alert,
		azure: azureCheckApplies(config, applicable)
			? new AzurePriceWatch({
					alert,
					fetchPrices: (scope, now) => fetchAzureVmPrices(scope, now),
					store: mongoAzureCheckStore,
				})
			: null,
		billingMode: config.billingMode,
		fetchEcb: () => fetchEcbRate(),
		fetchHetzner:
			applicable && hetzner ? () => fetchHetznerPricing(hetzner) : null,
		noticeSender: {
			activity: (entry) => logActivity({ ...entry, actorType: "system" }),
			brand: serverBrand().name,
			email: deps.email,
			webUrl: config.publicWebUrl,
		},
		notices: mongoNoticeStore,
		polar: priceWatchPolar(deps.polar, config.priceWatchPolarWrite),
		products: config.polarProducts,
		store: mongoPriceWatchStore,
		subscriptions: mongoSubscriptions,
	});
}
