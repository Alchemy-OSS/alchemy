import type { LocationId, PriceZoneId } from "@alchemy/shared/locations";
import {
	installOpenLocations,
	openLocationsFor,
	type ZoneBilling,
	zoneClosedReason,
} from "@alchemy/shared/open-locations";
import { PRICE_ZONES, SELLABLE_PLAN_LIST } from "@alchemy/shared/plans";

import type { AppConfig } from "../config";
import { createLogger } from "../lib/logger";
import { runningMeterKey } from "../price-watch/polar-catalog";
import { type CatalogIds, mongoCatalogIds } from "../price-watch/polar-sync";

const log = createLogger("open-locations");

type OpenLocationsConfig = Pick<
	AppConfig,
	"billingMode" | "openPriceZones" | "polarProducts"
> &
	Partial<Pick<AppConfig, "azure" | "serverCloud">>;

/**
 * The Azure regions customers buy in with `SERVER_CLOUD=azure`
 * (`AZURE_LOCATION` and `AZURE_REGIONS`); null on Hetzner.
 */
export function sellingAzureRegions(
	config: Pick<OpenLocationsConfig, "azure" | "serverCloud">
): string[] | null {
	if (config.serverCloud !== "azure") {
		return null;
	}
	return config.azure ? [...config.azure.regions.keys()] : [];
}

/**
 * The listed zones whose running meter exists for every sellable plan,
 * given the Polar catalog keys the price watch's sync recorded.
 */
export function meteredZonesOf(
	zones: readonly PriceZoneId[],
	catalogKeys: ReadonlySet<string>
): PriceZoneId[] {
	return zones.filter((zone) =>
		SELLABLE_PLAN_LIST.every((plan) =>
			catalogKeys.has(runningMeterKey(plan.id, PRICE_ZONES[zone]))
		)
	);
}

/** What the open-location rule reads from the API configuration. */
export function zoneBillingOf(
	config: OpenLocationsConfig,
	catalogKeys: ReadonlySet<string> = new Set()
): ZoneBilling {
	return {
		meteredZones: meteredZonesOf(config.openPriceZones, catalogKeys),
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
 * listed zone that stays closed is logged once per reason. Runs at start,
 * after the price watch's first refresh and before the HTTP server
 * listens; usage billing reads the meters the Polar sync recorded.
 */
export async function refreshOpenLocations(
	config: OpenLocationsConfig,
	ids: Pick<CatalogIds, "all"> = mongoCatalogIds
): Promise<readonly LocationId[]> {
	const needsMeters =
		config.billingMode === "usage" && config.openPriceZones.length > 0;
	const catalogKeys = needsMeters
		? new Set((await ids.all()).keys())
		: new Set<string>();
	const billing = zoneBillingOf(config, catalogKeys);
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
	const open = installOpenLocations(
		openLocationsFor(billing, sellingAzureRegions(config))
	);
	if (open.length === 0) {
		log.error("no location is open for new servers", {
			serverCloud: config.serverCloud,
		});
	}
	log.info("open locations", { locations: open.join(",") });
	return open;
}
