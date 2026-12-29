import { planPricesIn } from "./location-prices";
import { type LocationId, type PriceZoneId, priceZoneOf } from "./locations";
import { type Plan, type PlanPrices, planSellableIn } from "./plans";

/**
 * The prices `GET /api/catalog` lists per plan (issue #106), so other
 * sites need no copy of the pricing code. Every location of a price zone
 * costs the same, so a plan carries one entry per zone, and the catalogue
 * one map from location to zone: a plan's price in a location is
 * `plan.zonePrices[catalog.locationPriceZones[location]]`.
 */

/** What a plan costs in one price zone, USD cents. */
export type ZonePlanPrices = Pick<
	PlanPrices,
	"priceHourlyCents" | "priceMonthlyCents"
>;

/** Only the zones where the plan is on sale. */
export type PlanPricesByZone = Partial<Record<PriceZoneId, ZonePlanPrices>>;

/** The price zone of each location. */
export type LocationPriceZones = Partial<Record<LocationId, PriceZoneId>>;

/**
 * A plan's prices in each price zone with a location where a new server of
 * it can be bought (`planSellableIn`), from the function the panel and the
 * checkout price with (`planPricesIn`). Empty for a retired plan.
 */
export function planPricesByZone(plan: Plan): PlanPricesByZone {
	const prices: PlanPricesByZone = {};
	for (const location of plan.locations) {
		const zone = priceZoneOf(location).id;
		if (prices[zone] || !planSellableIn(plan, location)) {
			continue;
		}
		const { priceHourlyCents, priceMonthlyCents } = planPricesIn(
			plan,
			location
		);
		prices[zone] = { priceHourlyCents, priceMonthlyCents };
	}
	return prices;
}

export function locationPriceZones(
	locations: readonly { id: LocationId }[]
): LocationPriceZones {
	return Object.fromEntries(
		locations.map(({ id }) => [id, priceZoneOf(id).id])
	);
}
