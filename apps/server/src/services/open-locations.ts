import type { LocationId } from "@alchemy/shared/locations";
import {
	installOpenLocations,
	openLocationsFor,
	type ZoneBilling,
	zoneClosedReason,
} from "@alchemy/shared/open-locations";
import { SELLABLE_PLAN_LIST } from "@alchemy/shared/plans";

import type { AppConfig } from "../config";
import { createLogger } from "../lib/logger";

const log = createLogger("open-locations");

type OpenLocationsConfig = Pick<
	AppConfig,
	"billingMode" | "openPriceZones" | "polarProducts"
>;

/** What the open-location rule reads from the API configuration. */
export function zoneBillingOf(config: OpenLocationsConfig): ZoneBilling {
	return {
		mode: config.billingMode,
		openZones: config.openPriceZones,
		planSlugs: SELLABLE_PLAN_LIST.map((plan) => plan.polarSlug),
		products: config.polarProducts,
	};
}

/** Closed-zone reasons already logged, so a repeat refresh stays quiet. */
const logged = new Set<string>();

/**
 * Decide which locations are open (`OPEN_PRICE_ZONES` and billing, see
 * `@alchemy/shared/open-locations`) and install the answer, so every
 * `isLocationOpen` check on the API and `GET /api/catalog` follow it. A
 * listed zone that stays closed is logged once per reason. Runs at start
 * and again after the price watch's first refresh, whose Polar sync may
 * have added the products a zone was waiting for.
 */
export function refreshOpenLocations(
	config: OpenLocationsConfig
): readonly LocationId[] {
	const billing = zoneBillingOf(config);
	for (const zone of billing.openZones) {
		const reason = zoneClosedReason(zone, billing);
		if (reason && !logged.has(`${zone}:${reason}`)) {
			logged.add(`${zone}:${reason}`);
			log.warn("price zone listed in OPEN_PRICE_ZONES stays closed", {
				reason,
				zone,
			});
		}
	}
	const open = installOpenLocations(openLocationsFor(billing));
	log.info("open locations", { locations: open.join(",") });
	return open;
}
