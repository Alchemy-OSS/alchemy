import { z } from "zod";

import type { BillingMode } from "./billing-mode";
import { DEFAULT_LOCATION } from "./default-location";
import {
	AZURE_LOCATION_IDS,
	BASE_PRICE_ZONE,
	isHetznerLocation,
	LAUNCH_LOCATIONS,
	LOCATION_LIST,
	type LocationId,
	LocationIdSchema,
	type LocationInfo,
	PRICE_ZONE_LIST,
	type PriceZoneId,
	PriceZoneIdSchema,
	planZoneSlug,
	priceZoneOf,
	zoneLocationIds,
} from "./locations";

/**
 * Which locations are open for new servers. An open location is shown,
 * priced, offered on the waitlist and sold; a closed one is never named to
 * customers (the public catalog, the web app and the docs leave it out),
 * while servers already running there keep working.
 *
 * Europe (the base price zone) is always open, and since 7 Dec 2026 it is
 * the only open zone. Within Europe only the launch locations
 * (`LAUNCH_LOCATIONS`: Helsinki since pricing v3, whose lower Hetzner
 * prices the Europe caps are costed on) take new servers; Nuremberg and
 * Falkenstein stay closed. Another price zone opens only when the operator
 * lists it in `OPEN_PRICE_ZONES` (`sin`, `us`) and billing can charge that
 * zone's own prices (`location-prices.ts`):
 *
 * - `BILLING_MODE=disabled`: nothing is billed, the listing is enough.
 * - Usage billing: every sellable plan also needs the zone's running
 *   meter in Polar (the price watch's Polar sync creates one per plan and
 *   zone and records it in `polar_catalog`), or the zone stays closed.
 * - Subscription billing: every sellable plan also needs the zone's
 *   product in `POLAR_PRODUCTS` (`spark-sin`, `spark-us`, see
 *   `planZoneSlug`), or the zone stays closed.
 *
 * With `SERVER_CLOUD=azure` the Azure regions take the place of Hetzner's
 * locations: a region the API runs servers in (`AZURE_LOCATION`,
 * `AZURE_REGIONS`) is open while its price zone is, by the same rule
 * (Europe always), and no Hetzner location takes new servers.
 *
 * The API decides ({@link openLocationsFor}) and installs the answer
 * ({@link installOpenLocations}); `GET /api/catalog` lists only the open
 * locations and carries them as `openLocations`, and clients install them
 * the same way (`installCatalogPrices`), so every {@link isLocationOpen}
 * check, on the API and in the apps, follows the API. Until something is
 * installed only the launch locations are open.
 */

/**
 * Parse `OPEN_PRICE_ZONES` (comma-separated price zone ids, such as
 * `sin,us`). Europe is always open, so `eu` may be listed or left out.
 * Throws on an unknown zone, so a typo never silently keeps a zone shut.
 */
export function parseOpenZones(
	value: string | null | undefined
): PriceZoneId[] {
	const zones: PriceZoneId[] = [];
	for (const item of (value ?? "").split(",")) {
		const id = item.trim().toLowerCase();
		if (id.length === 0) {
			continue;
		}
		const parsed = PriceZoneIdSchema.safeParse(id);
		if (!parsed.success) {
			throw new Error(
				`OPEN_PRICE_ZONES: unknown price zone "${id}" (known: ${PriceZoneIdSchema.options.join(", ")})`
			);
		}
		if (!zones.includes(parsed.data)) {
			zones.push(parsed.data);
		}
	}
	return zones;
}

/** What the open-location rule reads from the API configuration. */
export interface ZoneBilling {
	/**
	 * Usage billing: the zones whose running meter exists in Polar for every
	 * sellable plan (ignored in the other modes).
	 */
	meteredZones: readonly PriceZoneId[];
	mode: BillingMode;
	/** Zones the operator opened (`OPEN_PRICE_ZONES`). */
	openZones: readonly PriceZoneId[];
	/** `polarSlug` of every sellable plan (each needs its zone product). */
	planSlugs: readonly string[];
	/** `POLAR_PRODUCTS` (slug to Polar product id). */
	products: Readonly<Record<string, string>>;
}

/** Why a price zone is closed under a configuration; null when it is open. */
export function zoneClosedReason(
	zone: PriceZoneId,
	billing: ZoneBilling
): string | null {
	if (zone === BASE_PRICE_ZONE) {
		return null;
	}
	if (!billing.openZones.includes(zone)) {
		return `price zone "${zone}" is not in OPEN_PRICE_ZONES`;
	}
	if (billing.mode === "subscription") {
		const missing = billing.planSlugs
			.map((polarSlug) => planZoneSlug({ polarSlug }, zone))
			.filter((slug) => !billing.products[slug]);
		if (missing.length > 0) {
			return `POLAR_PRODUCTS has no product for ${missing.join(", ")}`;
		}
	}
	if (billing.mode === "usage" && !billing.meteredZones.includes(zone)) {
		return `Polar has no running meters for price zone "${zone}" yet (the price watch's Polar sync creates them)`;
	}
	return null;
}

/** The price zones open for new servers under a configuration. */
export function openPriceZones(billing: ZoneBilling): PriceZoneId[] {
	return PRICE_ZONE_LIST.filter(
		(zone) => zoneClosedReason(zone.id, billing) === null
	).map((zone) => zone.id);
}

/**
 * The locations of a set of open price zones: the launch locations of
 * Europe (always open) and every Hetzner location of the other zones
 * listed (Azure regions open only with `SERVER_CLOUD=azure`).
 */
export function openZoneLocations(zones: readonly PriceZoneId[]): LocationId[] {
	const others = zones.filter((zone) => zone !== BASE_PRICE_ZONE);
	return [
		...LAUNCH_LOCATIONS,
		...zoneLocationIds(others).filter(isHetznerLocation),
	];
}

/**
 * The locations open for new servers under a configuration: the launch
 * locations of Europe and every location of the other open zones; with
 * `azureRegions` (`SERVER_CLOUD=azure`: the regions the API runs servers
 * in) the customer Azure regions among them whose price zone is open, in
 * {@link AZURE_LOCATION_IDS} order (Singapore first).
 */
export function openLocationsFor(
	billing: ZoneBilling,
	azureRegions: readonly string[] | null = null
): LocationId[] {
	const zones = openPriceZones(billing);
	if (azureRegions === null) {
		return openZoneLocations(zones);
	}
	return AZURE_LOCATION_IDS.filter(
		(region) =>
			azureRegions.includes(region) && zones.includes(priceZoneOf(region).id)
	);
}

/** `CatalogResponse.openLocations` (optional; older APIs send none). */
export const OpenLocationsSchema = z.array(LocationIdSchema).min(1);

let installed: readonly LocationId[] = [...LAUNCH_LOCATIONS];

/** Make `locations` the open locations; returns them. */
export function installOpenLocations(
	locations: readonly LocationId[]
): readonly LocationId[] {
	installed = [...new Set(locations)];
	return installed;
}

/** The installed open locations (Helsinki until something is installed). */
export function currentOpenLocations(): readonly LocationId[] {
	return installed;
}

/**
 * The location of a create that names none: Helsinki while it is open,
 * else the first open location (Singapore first on Azure).
 */
export function defaultOpenLocation(): LocationId {
	return isLocationOpen(DEFAULT_LOCATION)
		? DEFAULT_LOCATION
		: (installed[0] ?? DEFAULT_LOCATION);
}

/** Whether new servers can be created in a location (and it is shown at all). */
export function isLocationOpen(location: LocationId): boolean {
	return installed.includes(location);
}

/**
 * Whether billing can charge a price zone: Europe always, another zone
 * once one of its locations is open. Existing servers in a closed location
 * of an open zone (Nuremberg and Falkenstein in Europe) are still billed
 * at the zone's prices.
 */
export function isPriceZoneOpen(zone: PriceZoneId): boolean {
	return (
		zone === BASE_PRICE_ZONE ||
		zoneLocationIds([zone]).some((location) => isLocationOpen(location))
	);
}

/** The open locations of a list, in its order (plan locations, catalog). */
export function openLocationsOf(
	locations: readonly LocationId[]
): LocationId[] {
	return locations.filter(isLocationOpen);
}

/** The locations customers see and can deploy to, in location list order. */
export function openLocationList(): LocationInfo[] {
	return LOCATION_LIST.filter((location) => isLocationOpen(location.id));
}
