import { z } from "zod";

/**
 * Hetzner locations, their network zones and their price zones: the one
 * place that says where Alchemy runs. Runtime-independent of `plans.ts`,
 * so the Hetzner offer table (`hetzner-offers.ts`) and `plans.ts` can both
 * build on it.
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

/**
 * The US locations. Hetzner sells only the first CPX generation there
 * (cpx21 ... cpx51), with other sizes and prices than Europe.
 */
export const US_LOCATIONS = [
	"ash",
	"hil",
] as const satisfies readonly LocationId[];

/** Every location. */
export const ALL_LOCATIONS = LocationIdSchema.options;

/**
 * Locations open for new servers. Every location is open: billing charges
 * each location's own price (`planPricesIn`), and the server type of each
 * plan there comes from `planServerTypeIn`.
 */
export const LAUNCH_LOCATIONS: readonly LocationId[] = ALL_LOCATIONS;

/** Shown as "coming soon" with a waitlist instead of being sold (none today). */
export const COMING_SOON_LOCATIONS: readonly LocationId[] =
	ALL_LOCATIONS.filter((id) => !LAUNCH_LOCATIONS.includes(id));

/** Whether new servers can be created in a location. */
export function isLocationOpen(id: LocationId): boolean {
	return LAUNCH_LOCATIONS.includes(id);
}

/** Hetzner network zones; a Floating IP can only move within its zone. */
export const NetworkZoneSchema = z.enum([
	"eu-central",
	"us-east",
	"us-west",
	"ap-southeast",
]);
export type NetworkZone = z.infer<typeof NetworkZoneSchema>;

export interface LocationInfo {
	city: string;
	/** Not open for new servers yet; the UI offers the waitlist. */
	comingSoon: boolean;
	country: string;
	flag: string;
	id: LocationId;
	/** The Hetzner network zone (one waker per zone). */
	networkZone: NetworkZone;
}

const location = (
	id: LocationId,
	city: string,
	country: string,
	flag: string,
	networkZone: NetworkZone
): LocationInfo => ({
	city,
	comingSoon: !isLocationOpen(id),
	country,
	flag,
	id,
	networkZone,
});

export const LOCATIONS: Record<LocationId, LocationInfo> = {
	ash: location("ash", "Ashburn, VA", "USA", "🇺🇸", "us-east"),
	fsn1: location("fsn1", "Falkenstein", "Germany", "🇩🇪", "eu-central"),
	hel1: location("hel1", "Helsinki", "Finland", "🇫🇮", "eu-central"),
	hil: location("hil", "Hillsboro, OR", "USA", "🇺🇸", "us-west"),
	nbg1: location("nbg1", "Nuremberg", "Germany", "🇩🇪", "eu-central"),
	sin: location("sin", "Singapore", "Singapore", "🇸🇬", "ap-southeast"),
};

export const LOCATION_LIST = Object.values(LOCATIONS);

/** The network zone of a location. */
export function networkZoneOf(id: LocationId): NetworkZone {
	return LOCATIONS[id].networkZone;
}

/**
 * Network zones that run a waker: every zone with an open location, so a
 * paid static-IP server can wake on connect wherever it runs.
 */
export const LAUNCH_WAKER_NETWORK_ZONES: readonly NetworkZone[] =
	NetworkZoneSchema.options.filter((zone) =>
		LAUNCH_LOCATIONS.some((id) => networkZoneOf(id) === zone)
	);

// ---------------------------------------------------------------------------
// Price zones
// ---------------------------------------------------------------------------

export const PriceZoneIdSchema = z.enum(["eu", "sin", "us"]);
export type PriceZoneId = z.infer<typeof PriceZoneIdSchema>;

export interface PriceZone {
	id: PriceZoneId;
	/** Locations billed at this zone's prices (same Hetzner prices). */
	locations: readonly LocationId[];
	/** Zone name on the pricing page, in alerts and in admin views ("Singapore"). */
	name: string;
	/** Region heading customers see when locations are grouped ("Asia"). */
	region: string;
}

/**
 * Price zones: locations with the same Hetzner prices. The prices of each
 * plan in a zone follow Hetzner's own price ratio for the plan's server
 * there (`locationPriceRatio` in `hetzner-offers.ts`); Europe is the base.
 */
export const PRICE_ZONES: Record<PriceZoneId, PriceZone> = {
	/** Costed on Nuremberg and Falkenstein; Helsinki is cheaper for us. */
	eu: {
		id: "eu",
		locations: EU_LOCATIONS,
		name: "Europe",
		region: "Europe",
	},
	sin: {
		id: "sin",
		locations: ["sin"],
		name: "Singapore",
		region: "Asia",
	},
	/** Hetzner sells only the first CPX generation in the US. */
	us: {
		id: "us",
		locations: US_LOCATIONS,
		name: "United States",
		region: "United States",
	},
};

/** Price zones in display order: Europe, United States, Singapore. */
export const PRICE_ZONE_LIST: PriceZone[] = [
	PRICE_ZONES.eu,
	PRICE_ZONES.us,
	PRICE_ZONES.sin,
];

/** The price zone of a location (every location is in exactly one). */
export function priceZoneOf(id: LocationId): PriceZone {
	const zone = PRICE_ZONE_LIST.find((candidate) =>
		candidate.locations.includes(id)
	);
	if (!zone) {
		throw new Error(`Location "${id}" has no price zone`);
	}
	return zone;
}
