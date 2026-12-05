import { locationPriceRatio, planOfferIn } from "./hetzner-offers";
import {
	LOCATION_LIST,
	type LocationId,
	type LocationInfo,
	PRICE_ZONE_LIST,
	type PriceZone,
	type PriceZoneId,
} from "./locations";
import { type Plan, type PlanPrices, planSellableIn } from "./plans";
import { PLAN_PRICE_FIELDS, roundPriceUp } from "./price-book";

/**
 * Plans as sold in one location: that location's prices, server type,
 * specs and included traffic. The prices in `PLANS` (and the live price
 * book) are the Europe base; every other location multiplies them by
 * Hetzner's own price ratio for the plan's server there
 * (`locationPriceRatio`), so the price watch, the repricer and billing
 * all follow a base price change without a second price table.
 */

/**
 * A plan's customer prices in a location: the running hourly price and
 * the monthly price are the base times the location's ratio, rounded up
 * (hourly to its 0.1 cent step, monthly to the next x.99, never below
 * base × ratio). The asleep price does not scale: a hibernated server
 * costs only its Volume, which Hetzner prices the same everywhere.
 */
export function planPricesIn(plan: Plan, location: LocationId): PlanPrices {
	const ratio = locationPriceRatio(plan, location);
	if (ratio === 1) {
		return {
			priceHibernatedHourlyCents: plan.priceHibernatedHourlyCents,
			priceHourlyCents: plan.priceHourlyCents,
			priceMonthlyCents: plan.priceMonthlyCents,
		};
	}
	return {
		priceHibernatedHourlyCents: plan.priceHibernatedHourlyCents,
		priceHourlyCents: roundPriceUp(
			plan.priceHourlyCents * ratio,
			PLAN_PRICE_FIELDS.priceHourlyCents
		),
		priceMonthlyCents: roundPriceUp(
			plan.priceMonthlyCents * ratio,
			PLAN_PRICE_FIELDS.priceMonthlyCents
		),
	};
}

/**
 * The plan as sold in a location: that location's prices, Hetzner server
 * type, vCPU, local disk and included traffic (memory and the Volume are
 * the same everywhere). Use it wherever a price or spec is shown, checked
 * or billed for one location.
 */
export function planInLocation(plan: Plan, location: LocationId): Plan {
	const offer = planOfferIn(plan, location);
	return {
		...plan,
		...planPricesIn(plan, location),
		diskGb: offer.diskGb,
		hetznerServerType: offer.serverType,
		includedTrafficTb: offer.includedTrafficTb,
		vcpu: offer.vcpu,
	};
}

/** One region of a plan: its open locations and the plan as sold there. */
export interface PlanPriceRegion {
	/** Open locations of the region where the plan is sold. */
	locations: LocationInfo[];
	/** The plan with the region's prices, server type and specs. */
	plan: Plan;
	/** Customer-facing region heading ("Europe", "United States", "Asia"). */
	region: string;
	zone: PriceZoneId;
}

/**
 * Where a plan is sold, grouped by region (Europe, United States, Asia, in
 * that order), each with the plan as sold there. One location price per
 * region: every location of a price zone has the same Hetzner prices.
 * Regions where the plan is not sold are left out.
 */
export function planPriceRegions(plan: Plan): PlanPriceRegion[] {
	return PRICE_ZONE_LIST.flatMap((zone) => {
		const locations = LOCATION_LIST.filter(
			(location) =>
				zone.locations.includes(location.id) &&
				planSellableIn(plan, location.id)
		);
		const [first] = locations;
		if (!first) {
			return [];
		}
		return [
			{
				locations,
				plan: planInLocation(plan, first.id),
				region: zone.region,
				zone: zone.id,
			},
		];
	});
}

// ---------------------------------------------------------------------------
// Polar products per price zone (subscription billing)
// ---------------------------------------------------------------------------

/** A representative location of a price zone (all of its locations cost the same). */
export function zoneLocation(zone: Pick<PriceZone, "locations">): LocationId {
	const [first] = zone.locations;
	if (!first) {
		throw new Error("A price zone has no location");
	}
	return first;
}

/**
 * The `POLAR_PRODUCTS` slug of a plan's fixed-price product in a price
 * zone (subscription billing): Europe keeps the plan's own slug (`spark`),
 * other zones add the zone (`spark-sin`, `spark-us`).
 */
export function planZoneSlug(
	plan: Pick<Plan, "polarSlug">,
	zone: PriceZoneId
): string {
	return zone === "eu" ? plan.polarSlug : `${plan.polarSlug}-${zone}`;
}

/**
 * The Polar catalog key of a plan's product in a price zone: `plan:spark`
 * in Europe (and for the usage product, which carries every zone's
 * meters), `plan:spark:sin` and `plan:spark:us` otherwise.
 */
export function planZoneKey(planId: string, zone: PriceZoneId): string {
	return zone === "eu" ? `plan:${planId}` : `plan:${planId}:${zone}`;
}
