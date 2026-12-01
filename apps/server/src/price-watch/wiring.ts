import type { PolarClient } from "@alchemy/auth/lib/payments";

import type { AppConfig } from "../config";
import { serverBrand } from "../lib/brand";
import type { EmailTransport } from "../lib/email";
import { logActivity } from "../services/activity";
import type { CapacityGauge } from "../services/capacity-gauge";
import { sendOpsEvent } from "../services/platform-watchdog";
import type { AppDeps } from "../types";
import { PriceWatch } from "./job";
import { mongoNoticeStore } from "./notice-store";
import { mongoCatalogIds, polarCatalogApi } from "./polar-sync";
import { fetchEcbRate, fetchHetznerPricing } from "./sources";
import { mongoPriceWatchStore } from "./store";
import { mongoSubscriptions } from "./subscribers";

/**
 * The price watch of the API, on MongoDB, the shared Hetzner reader and
 * budget, the ECB rates, Polar and the operator alert path. It applies
 * only where real Hetzner billing does (driver `alchemy` with a token);
 * on the local simulator it reports "not applicable" and the seed prices
 * stay in use.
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
	return new PriceWatch({
		alert: (event) =>
			sendOpsEvent(
				{
					config,
					emailOperators: (subject, text) =>
						deps.capacity.emailOperators(subject, text),
				},
				event
			),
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
		polar: deps.polar
			? { api: polarCatalogApi(deps.polar), ids: mongoCatalogIds }
			: null,
		products: config.polarProducts,
		store: mongoPriceWatchStore,
		subscriptions: mongoSubscriptions,
	});
}
