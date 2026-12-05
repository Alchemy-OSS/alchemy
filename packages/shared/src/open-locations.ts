import { z } from "zod";

import type { BillingMode } from "./billing-mode";
import {
	BASE_PRICE_ZONE,
	EU_LOCATIONS,
	type LocationId,
	LocationIdSchema,
	PRICE_ZONE_LIST,
	type PriceZoneId,
	PriceZoneIdSchema,
	zoneLocationIds,
} from "./locations";

/**
 * Which locations are open for new servers. A location outside Europe is
 * sold at its own price (`location-prices.ts`), so it may only open where
 * billing can charge that price:
 *
 * - `BILLING_MODE=disabled`: nothing is billed, every location is open.
 * - Billing on: Europe (the base zone) is always open; another price zone
 *   opens only when the operator lists it in `POLAR_LIVE_ZONES` (its Polar
 *   meters and prices exist) and, with subscription billing, every
 *   sellable plan has that zone's product in `POLAR_PRODUCTS`
 *   (`spark-sin`, `spark-us`, see {@link zoneProductSlug}).
 *
 * The API decides ({@link openLocationsFor}) and installs the answer
 * ({@link installOpenLocations}); `GET /api/catalog` carries it as
 * `openLocations` and clients install it the same way, so every
 * `isLocationOpen` check, on the API and in the apps, follows the API.
 * Until something is installed only Europe is open.
 */

/**
 * The `POLAR_PRODUCTS` slug of a plan's fixed-price product in a price
 * zone (subscription billing): Europe keeps the plan's own slug
 * (`spark`), other zones add the zone (`spark-sin`, `spark-us`).
 */
export function zoneProductSlug(polarSlug: string, zone: PriceZoneId): string {
	return zone === BASE_PRICE_ZONE ? polarSlug : `${polarSlug}-${zone}`;
}

/**
 * Parse `POLAR_LIVE_ZONES` (comma-separated price zone ids, e.g.
 * `sin,us`). Europe is always live, so `eu` may be listed or left out.
 * Throws on an unknown zone, so a typo never silently keeps a zone shut.
 */
export function parseLiveZones(value: string | null | undefined): PriceZoneId[] {
	const zones: PriceZoneId[] = [];
	for (const item of (value ?? "").split(",")) {
		const id = item.trim().toLowerCase();
		if (id.length === 0) {
			continue;
		}
		const parsed = PriceZoneIdSchema.safeParse(id);
		if (!parsed.success) {
			throw new Error(
				`POLAR_LIVE_ZONES: unknown price zone "${id}" (known: ${PriceZoneIdSchema.options.join(", ")})`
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
	/** Zones whose Polar meters and prices exist (`POLAR_LIVE_ZONES`). */
	liveZones: readonly PriceZoneId[];
	mode: BillingMode;
	/** `polarSlug` of every sellable plan (each needs its zone product). */
	planSlugs: readonly string[];
	/** `POLAR_PRODUCTS` (slug -> Polar product id). */
	products: Readonly<Record<string, string>>;
}

/** Why a price zone is closed under a billing configuration; null when open. */
export function zoneClosedReason(
	zone: PriceZoneId,
	billing: ZoneBilling
): string | null {
	if (billing.mode === "disabled" || zone === BASE_PRICE_ZONE) {
		return null;
	}
	if (!billing.liveZones.includes(zone)) {
		return `price zone "${zone}" is not in POLAR_LIVE_ZONES`;
	}
	if (billing.mode === "subscription") {
		const missing = billing.planSlugs
			.map((slug) => zoneProductSlug(slug, zone))
			.filter((slug) => !billing.products[slug]);
		if (missing.length > 0) {
			return `POLAR_PRODUCTS has no product for ${missing.join(", ")}`;
		}
	}
	return null;
}

/** The price zones open for new servers under a billing configuration. */
export function openPriceZones(billing: ZoneBilling): PriceZoneId[] {
	return PRICE_ZONE_LIST.filter(
		(zone) => zoneClosedReason(zone.id, billing) === null
	).map((zone) => zone.id);
}

/** The locations open for new servers under a billing configuration. */
export function openLocationsFor(billing: ZoneBilling): LocationId[] {
	return zoneLocationIds(openPriceZones(billing));
}

/** `CatalogResponse.openLocations` (optional; older APIs send none). */
export const OpenLocationsSchema = z.array(LocationIdSchema);

let installed: readonly LocationId[] = [...EU_LOCATIONS];

/** Make `locations` the open locations; returns them. */
export function installOpenLocations(
	locations: readonly LocationId[]
): readonly LocationId[] {
	installed = [...new Set(locations)];
	return installed;
}

/** The installed open locations (Europe until something is installed). */
export function currentOpenLocations(): readonly LocationId[] {
	return installed;
}

/** Whether new servers can be created in a location. */
export function isLocationOpen(location: LocationId): boolean {
	return installed.includes(location);
}
