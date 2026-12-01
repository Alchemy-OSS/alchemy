import {
	formatCents,
	LOCATION_LIST,
	LOCATIONS,
	type LocationInfo,
	type Plan,
	PRICE_ZONE_LIST,
	type PriceZone,
	planPricesInZone,
} from "@alchemy/shared/plans";

/**
 * Regions and their prices for the marketing pages (go-live: every region
 * sells every plan). Prices come from `planPricesInZone`, the one accessor
 * of the zone prices in `@alchemy/shared/plans`, so these pages never keep
 * a second price table.
 */

/**
 * Readable list of cities ("Falkenstein, Nuremberg and Helsinki"), every
 * region by default.
 */
export function citySummary(
	locations: readonly LocationInfo[] = LOCATION_LIST
): string {
	const cities = locations.map((location) => location.city);
	if (cities.length <= 1) {
		return cities.join("");
	}
	return `${cities.slice(0, -1).join(", ")} and ${cities.at(-1)}`;
}

export interface PriceZoneRegions {
	/** The zone's cities as one phrase ("Ashburn, VA and Hillsboro, OR"). */
	cities: string;
	zone: PriceZone;
}

/** Every price zone with its cities, Europe first. */
export const PRICE_ZONE_REGIONS: readonly PriceZoneRegions[] =
	PRICE_ZONE_LIST.map((zone) => ({
		cities: citySummary(zone.locations.map((id) => LOCATIONS[id])),
		zone,
	}));

/**
 * Where servers run, grouped by price zone: "Falkenstein, Nuremberg and
 * Helsinki (Europe), Ashburn, VA and Hillsboro, OR (United States) and
 * Singapore".
 */
export function regionsSentence(): string {
	const parts = PRICE_ZONE_REGIONS.map(({ cities, zone }) =>
		cities === zone.name ? cities : `${cities} (${zone.name})`
	);
	return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** A plan's monthly price in every zone, in one line ("Europe $…, United States $…, Singapore $…"). */
export function zoneMonthlyPrices(plan: Plan): string {
	return PRICE_ZONE_REGIONS.map(
		({ zone }) =>
			`${zone.name} ${formatCents(planPricesInZone(plan, zone.id).priceMonthlyCents)}`
	).join(", ");
}
