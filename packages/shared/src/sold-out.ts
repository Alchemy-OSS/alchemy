import {
	isPlanInStock,
	type PlanAvailabilityResponse,
	type SoldOutAlternative,
} from "./availability";
import { planPricesIn } from "./location-prices";
import {
	LOCATION_LIST,
	LOCATIONS,
	type LocationId,
	type Plan,
	planSellableIn,
	priceZoneOf,
	SELLABLE_PLAN_LIST,
} from "./plans";
import {
	currentSalePauses,
	isPlanPaused,
	type SalePauses,
} from "./sale-pauses";

/**
 * Sold out: when Hetzner has no stock of a plan's server type in a region,
 * the region step of the deploy wizard and the 409 `capacity_unavailable`
 * answer offer, in this order:
 *
 * 1. `same_plan_elsewhere`: the same plan in the nearest region that sells
 *    it and has it in stock, regions of the same price zone first;
 * 2. `next_plan_here`: the next bigger plan in the same region that is in
 *    stock.
 *
 * Only pairs that can be bought right now count: the region is open
 * (`planSellableIn`), Hetzner has stock and the price watch has not paused
 * the plan in that zone. Each comes with its price there (`planPricesIn`).
 */

/** Rough city coordinates (degrees) of each location, to order regions by distance. */
export const LOCATION_COORDINATES: Readonly<
	Record<LocationId, { lat: number; lon: number }>
> = {
	ash: { lat: 39.04, lon: -77.49 },
	australiaeast: { lat: -33.87, lon: 151.21 },
	centralindia: { lat: 18.52, lon: 73.86 },
	eastasia: { lat: 22.32, lon: 114.17 },
	eastus: { lat: 37.43, lon: -78.66 },
	fsn1: { lat: 50.48, lon: 12.37 },
	hel1: { lat: 60.17, lon: 24.94 },
	hil: { lat: 45.52, lon: -122.99 },
	indonesiacentral: { lat: -6.21, lon: 106.85 },
	japaneast: { lat: 35.68, lon: 139.69 },
	malaysiawest: { lat: 3.14, lon: 101.69 },
	nbg1: { lat: 49.45, lon: 11.08 },
	northcentralus: { lat: 41.88, lon: -87.63 },
	sin: { lat: 1.35, lon: 103.82 },
	southeastasia: { lat: 1.28, lon: 103.83 },
	swedencentral: { lat: 60.67, lon: 17.14 },
	westeurope: { lat: 52.37, lon: 4.9 },
	westus2: { lat: 47.23, lon: -119.85 },
};

const EARTH_RADIUS_KM = 6371;
const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Great circle distance between two locations, in km. */
export function locationDistanceKm(from: LocationId, to: LocationId): number {
	const a = LOCATION_COORDINATES[from];
	const b = LOCATION_COORDINATES[to];
	const dLat = toRadians(b.lat - a.lat);
	const dLon = toRadians(b.lon - a.lon);
	const h =
		Math.sin(dLat / 2) ** 2 +
		Math.cos(toRadians(a.lat)) *
			Math.cos(toRadians(b.lat)) *
			Math.sin(dLon / 2) ** 2;
	return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

/**
 * Every other location of the same cloud, nearest first, with the
 * locations of the same price zone ahead of all others. (A Hetzner
 * location never suggests an Azure region or back: one cloud sells at a
 * time, `SERVER_CLOUD`.)
 */
export function nearestLocations(location: LocationId): LocationId[] {
	const zone = priceZoneOf(location).id;
	const { cloud } = LOCATIONS[location];
	return LOCATION_LIST.filter(
		(entry) => entry.id !== location && entry.cloud === cloud
	)
		.map((entry) => entry.id)
		.sort((a, b) => {
			const zoneA = priceZoneOf(a).id === zone ? 0 : 1;
			const zoneB = priceZoneOf(b).id === zone ? 0 : 1;
			return (
				zoneA - zoneB ||
				locationDistanceKm(location, a) - locationDistanceKm(location, b)
			);
		});
}

const alternative = (
	kind: SoldOutAlternative["kind"],
	plan: Plan,
	location: LocationId
): SoldOutAlternative => {
	const prices = planPricesIn(plan, location);
	return {
		kind,
		location,
		planId: plan.id,
		priceHourlyCents: prices.priceHourlyCents,
		priceMonthlyCents: prices.priceMonthlyCents,
	};
};

/**
 * What to offer instead of `planId` in `location` (sold out there): at
 * most one {@link SoldOutAlternative} of each kind, in the order of the
 * module comment. `plans` are the plans on offer, cheapest first (the
 * deploy wizard passes the ones that run the chosen game); `salePauses`
 * defaults to the installed pause list.
 */
export function soldOutAlternatives(input: {
	availability: Pick<PlanAvailabilityResponse, "plans">;
	location: LocationId;
	planId: string;
	plans?: readonly Plan[];
	salePauses?: SalePauses;
}): SoldOutAlternative[] {
	const plans = input.plans ?? SELLABLE_PLAN_LIST;
	const pauses = input.salePauses ?? currentSalePauses();
	const index = plans.findIndex((candidate) => candidate.id === input.planId);
	const plan = plans[index];
	if (!plan) {
		return [];
	}
	const offered = (candidate: Plan, location: LocationId): boolean =>
		planSellableIn(candidate, location) &&
		isPlanInStock(input.availability, candidate.id, location) &&
		!isPlanPaused(pauses, candidate.id, location);
	const out: SoldOutAlternative[] = [];
	const elsewhere = nearestLocations(input.location).find((location) =>
		offered(plan, location)
	);
	if (elsewhere) {
		out.push(alternative("same_plan_elsewhere", plan, elsewhere));
	}
	const bigger = plans
		.slice(index + 1)
		.find((candidate) => offered(candidate, input.location));
	if (bigger) {
		out.push(alternative("next_plan_here", bigger, input.location));
	}
	return out;
}
