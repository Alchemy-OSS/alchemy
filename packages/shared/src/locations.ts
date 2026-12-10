import { z } from "zod";

/**
 * Where servers run: Hetzner locations, their network zones (one waker
 * per zone) and their price zones (locations with the same Hetzner
 * prices). Runtime-independent of `plans.ts`, so the Hetzner offer table
 * (`hetzner-offers.ts`), the open-location rule (`open-locations.ts`) and
 * `plans.ts` can all build on it. `plans.ts` re-exports everything here
 * for its existing importers.
 */

export const LocationIdSchema = z.enum([
	"fsn1",
	"nbg1",
	"hel1",
	"ash",
	"hil",
	"sin",
]);
export type LocationId = z.infer<typeof LocationIdSchema>;

/**
 * The EU locations: the base price zone (see {@link PRICE_ZONES}) and the
 * only ones that sell the cost-optimized CX server types.
 */
export const EU_LOCATIONS = [
	"fsn1",
	"nbg1",
	"hel1",
] as const satisfies readonly LocationId[];

/** Every location. */
export const ALL_LOCATIONS = LocationIdSchema.options;

/**
 * The locations of the base price zone (Europe) that take new servers:
 * Helsinki only since pricing v3 (10 Dec 2026). The monthly caps are
 * costed on Helsinki, the cheapest EU location, and would lose money in
 * Nuremberg or Falkenstein. When Helsinki has no stock of a plan's server
 * type, that plan is sold out in Europe (waitlist); it is never placed in
 * another EU location instead. Servers already running in Nuremberg or
 * Falkenstein keep working there. Other price zones open on top of this
 * per `OPEN_PRICE_ZONES` (`open-locations.ts`).
 */
export const LAUNCH_LOCATIONS = [
	"hel1",
] as const satisfies readonly LocationId[];

/** Hetzner network zones; a Floating IP can only move within its zone. */
export const NetworkZoneSchema = z.enum([
	"eu-central",
	"us-east",
	"us-west",
	"ap-southeast",
]);
export type NetworkZone = z.infer<typeof NetworkZoneSchema>;

/**
 * v5 H5: zones that run a waker at launch. One EU waker serves every
 * eu-central location; US and Singapore wakers are deployed only once the
 * zone has a paid static-IP server. Until then wake-on-connect is not
 * offered in those zones (the API refuses it with `waker_unavailable`);
 * the server and its Static IP work as everywhere else.
 */
export const LAUNCH_WAKER_NETWORK_ZONES = [
	"eu-central",
] as const satisfies readonly NetworkZone[];

export interface LocationInfo {
	city: string;
	country: string;
	flag: string;
	id: LocationId;
	/** v5 H5: the Hetzner network zone (one waker per zone). */
	networkZone: NetworkZone;
}

export const LOCATIONS: Record<LocationId, LocationInfo> = {
	ash: {
		city: "Ashburn, VA",
		country: "USA",
		flag: "🇺🇸",
		id: "ash",
		networkZone: "us-east",
	},
	fsn1: {
		city: "Falkenstein",
		country: "Germany",
		flag: "🇩🇪",
		id: "fsn1",
		networkZone: "eu-central",
	},
	hel1: {
		city: "Helsinki",
		country: "Finland",
		flag: "🇫🇮",
		id: "hel1",
		networkZone: "eu-central",
	},
	hil: {
		city: "Hillsboro, OR",
		country: "USA",
		flag: "🇺🇸",
		id: "hil",
		networkZone: "us-west",
	},
	nbg1: {
		city: "Nuremberg",
		country: "Germany",
		flag: "🇩🇪",
		id: "nbg1",
		networkZone: "eu-central",
	},
	sin: {
		city: "Singapore",
		country: "Singapore",
		flag: "🇸🇬",
		id: "sin",
		networkZone: "ap-southeast",
	},
};

export const LOCATION_LIST: LocationInfo[] = Object.values(LOCATIONS);

/** The network zone of a location. */
export function networkZoneOf(location: LocationId): NetworkZone {
	return LOCATIONS[location].networkZone;
}

// ---------------------------------------------------------------------------
// Price zones
// ---------------------------------------------------------------------------

export const PriceZoneIdSchema = z.enum(["eu", "sin", "us"]);
export type PriceZoneId = z.infer<typeof PriceZoneIdSchema>;

/** The base price zone: always open, billed with the plain plan prices. */
export const BASE_PRICE_ZONE: PriceZoneId = "eu";

export interface PriceZone {
	id: PriceZoneId;
	/** Locations billed at this zone's prices (same Hetzner prices). */
	locations: readonly LocationId[];
	/** Zone name in the price rows, alerts and admin views ("Singapore"). */
	name: string;
}

/**
 * Hetzner charges different prices per location, so plan prices follow:
 * the prices in `PLANS` are the Europe base (costed on Nuremberg and
 * Falkenstein, the most expensive EU locations; Helsinki is cheaper for
 * us), and every other zone multiplies them by Hetzner's own price ratio
 * for the plan's server there (`locationPriceRatio` in
 * `hetzner-offers.ts`).
 */
export const PRICE_ZONES: Record<PriceZoneId, PriceZone> = {
	eu: { id: "eu", locations: EU_LOCATIONS, name: "Europe" },
	sin: { id: "sin", locations: ["sin"], name: "Singapore" },
	/** Hetzner sells only the first CPX generation in the US. */
	us: { id: "us", locations: ["ash", "hil"], name: "United States" },
};

/** Price zones in display order: Europe, United States, Singapore. */
export const PRICE_ZONE_LIST: PriceZone[] = [
	PRICE_ZONES.eu,
	PRICE_ZONES.us,
	PRICE_ZONES.sin,
];

/** The price zone of a location (every location is in exactly one). */
export function priceZoneOf(location: LocationId): PriceZone {
	const zone = PRICE_ZONE_LIST.find((candidate) =>
		candidate.locations.includes(location)
	);
	if (!zone) {
		throw new Error(`Location "${location}" has no price zone`);
	}
	return zone;
}

/** The locations of some price zones, in {@link LOCATION_LIST} order. */
export function zoneLocationIds(zones: readonly PriceZoneId[]): LocationId[] {
	return LOCATION_LIST.filter((location) =>
		zones.includes(priceZoneOf(location.id).id)
	).map((location) => location.id);
}

/**
 * The `POLAR_PRODUCTS` slug of a plan's fixed-price product in a price
 * zone (subscription billing): Europe keeps the plan's own slug
 * (`spark`), other zones add the zone (`spark-sin`, `spark-us`).
 */
export function planZoneSlug(
	plan: { polarSlug: string },
	zone: PriceZoneId
): string {
	return zone === BASE_PRICE_ZONE
		? plan.polarSlug
		: `${plan.polarSlug}-${zone}`;
}
