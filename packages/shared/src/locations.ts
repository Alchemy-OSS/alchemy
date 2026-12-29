import { z } from "zod";

import { isFlatPricePlan } from "./plan-ids";

/**
 * Where servers run: Hetzner locations, their network zones (one waker
 * per zone), the Azure regions customer servers run in since Hetzner
 * closed the account (9 Dec 2026, `SERVER_CLOUD=azure`), and the price
 * zones (locations billed at the same prices). Runtime-independent of
 * `plans.ts`, so the Hetzner offer table (`hetzner-offers.ts`), the
 * open-location rule (`open-locations.ts`) and `plans.ts` can all build on
 * it. `plans.ts` re-exports everything here for its existing importers.
 */

/** Hetzner locations (servers already there keep running; see `open-locations.ts`). */
export const HETZNER_LOCATION_IDS = [
	"fsn1",
	"nbg1",
	"hel1",
	"ash",
	"hil",
	"sin",
] as const;

/**
 * Azure regions a customer server can run in, as their Azure region name
 * (the location id is the region), in the order customers see them:
 * Singapore first, then the rest of Asia-Pacific, Europe and the US. A
 * region takes new servers only while the API's `AZURE_REGIONS` lists it
 * (`open-locations.ts`).
 */
export const AZURE_LOCATION_IDS = [
	"southeastasia",
	"eastasia",
	"malaysiawest",
	"indonesiacentral",
	"japaneast",
	"centralindia",
	"australiaeast",
	"swedencentral",
	"westeurope",
	"eastus",
	"northcentralus",
	"westus2",
] as const;

export const LocationIdSchema = z.enum([
	...HETZNER_LOCATION_IDS,
	...AZURE_LOCATION_IDS,
]);
export type LocationId = z.infer<typeof LocationIdSchema>;
export type HetznerLocationId = (typeof HETZNER_LOCATION_IDS)[number];
export type AzureLocationId = (typeof AZURE_LOCATION_IDS)[number];

/** The cloud a location belongs to. */
export type LocationCloud = "azure" | "hetzner";

/**
 * The EU locations: the base price zone (see {@link PRICE_ZONES}) and the
 * only ones that sell the cost-optimized CX server types.
 */
export const EU_LOCATIONS = [
	"fsn1",
	"nbg1",
	"hel1",
] as const satisfies readonly LocationId[];

/** Every location, Hetzner and Azure. */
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
	/** Where the location's servers run. */
	cloud: LocationCloud;
	country: string;
	flag: string;
	id: LocationId;
	/**
	 * v5 H5: the Hetzner network zone (one waker per zone). Null for an
	 * Azure region: no waker, so no wake-on-connect (the VM keeps its own
	 * static public IP while it is deallocated).
	 */
	networkZone: NetworkZone | null;
	/**
	 * #83: a public HTTPS address in the location that answers quickly, so a
	 * browser can time its delay to the location (optional, new; absent where
	 * nothing answers a browser).
	 */
	pingUrl?: string;
}

/**
 * #83: the ping address of an Azure region. Every region runs Azure AI
 * services' regional gateway (`<region>.api.cognitive.microsoft.com`, a
 * regional API Management gateway in that region's `cloudapp.azure.com`),
 * which answers `GET /` with an empty 200 and needs no Azure resource of
 * ours. It sends no CORS headers: browsers time it with a `no-cors` fetch.
 */
export function azurePingUrl(region: AzureLocationId): string {
	return `https://${region}.api.cognitive.microsoft.com/`;
}

const azure = (
	id: AzureLocationId,
	city: string,
	country: string,
	flag: string
): LocationInfo => ({
	city,
	cloud: "azure",
	country,
	flag,
	id,
	networkZone: null,
	pingUrl: azurePingUrl(id),
});

const HETZNER_LOCATIONS: Record<HetznerLocationId, LocationInfo> = {
	ash: {
		city: "Ashburn, VA",
		cloud: "hetzner",
		country: "USA",
		flag: "🇺🇸",
		id: "ash",
		networkZone: "us-east",
	},
	fsn1: {
		city: "Falkenstein",
		cloud: "hetzner",
		country: "Germany",
		flag: "🇩🇪",
		id: "fsn1",
		networkZone: "eu-central",
	},
	hel1: {
		city: "Helsinki",
		cloud: "hetzner",
		country: "Finland",
		flag: "🇫🇮",
		id: "hel1",
		networkZone: "eu-central",
	},
	hil: {
		city: "Hillsboro, OR",
		cloud: "hetzner",
		country: "USA",
		flag: "🇺🇸",
		id: "hil",
		networkZone: "us-west",
	},
	nbg1: {
		city: "Nuremberg",
		cloud: "hetzner",
		country: "Germany",
		flag: "🇩🇪",
		id: "nbg1",
		networkZone: "eu-central",
	},
	sin: {
		city: "Singapore",
		cloud: "hetzner",
		country: "Singapore",
		flag: "🇸🇬",
		id: "sin",
		networkZone: "ap-southeast",
	},
};

const AZURE_LOCATIONS: Record<AzureLocationId, LocationInfo> = {
	australiaeast: azure("australiaeast", "Sydney", "Australia", "🇦🇺"),
	centralindia: azure("centralindia", "Pune", "India", "🇮🇳"),
	eastasia: azure("eastasia", "Hong Kong", "Hong Kong", "🇭🇰"),
	eastus: azure("eastus", "Virginia", "USA", "🇺🇸"),
	indonesiacentral: azure("indonesiacentral", "Jakarta", "Indonesia", "🇮🇩"),
	japaneast: azure("japaneast", "Tokyo", "Japan", "🇯🇵"),
	malaysiawest: azure("malaysiawest", "Kuala Lumpur", "Malaysia", "🇲🇾"),
	northcentralus: azure("northcentralus", "Illinois", "USA", "🇺🇸"),
	southeastasia: azure("southeastasia", "Singapore", "Singapore", "🇸🇬"),
	swedencentral: azure("swedencentral", "Gävle", "Sweden", "🇸🇪"),
	westeurope: azure("westeurope", "Amsterdam", "Netherlands", "🇳🇱"),
	westus2: azure("westus2", "Washington", "USA", "🇺🇸"),
};

export const LOCATIONS: Record<LocationId, LocationInfo> = {
	...HETZNER_LOCATIONS,
	...AZURE_LOCATIONS,
};

/** Every location: Hetzner's, then Azure's in {@link AZURE_LOCATION_IDS} order. */
export const LOCATION_LIST: LocationInfo[] = [
	...Object.values(HETZNER_LOCATIONS),
	...AZURE_LOCATION_IDS.map((id) => AZURE_LOCATIONS[id]),
];

/**
 * The network zone of a location; for an Azure region, the zone of the
 * Hetzner location of the same area (`hetznerAreaOf`). Only Hetzner
 * locations have wakers ({@link wakesOnConnect}), so an Azure region's
 * zone only groups it (locks, admin views).
 */
export function networkZoneOf(location: LocationId): NetworkZone {
	return (
		LOCATIONS[location].networkZone ??
		(LOCATIONS[hetznerAreaOf(location)].networkZone as NetworkZone)
	);
}

/**
 * Whether a location's sleeping servers wake when a player connects: only
 * Hetzner locations, whose wakers hold the Floating IPs. An Azure server
 * keeps its static IP while deallocated and is started from the panel.
 */
export function wakesOnConnect(location: LocationId): boolean {
	return isHetznerLocation(location);
}

/** Whether a location is a Hetzner location (wakers, Floating IPs, golden images). */
export function isHetznerLocation(
	location: LocationId
): location is HetznerLocationId {
	return (HETZNER_LOCATION_IDS as readonly string[]).includes(location);
}

/** Whether a location is an Azure region (customer servers on `SERVER_CLOUD=azure`). */
export function isAzureLocation(
	location: LocationId
): location is AzureLocationId {
	// By id, not LOCATIONS: DTOs from older data may carry unknown ids.
	return (AZURE_LOCATION_IDS as readonly string[]).includes(location);
}

/** The Hetzner location of the same area as each Azure region. */
const AZURE_HETZNER_AREA: Record<AzureLocationId, HetznerLocationId> = {
	australiaeast: "sin",
	centralindia: "sin",
	eastasia: "sin",
	eastus: "ash",
	indonesiacentral: "sin",
	japaneast: "sin",
	malaysiawest: "sin",
	northcentralus: "ash",
	southeastasia: "sin",
	swedencentral: "hel1",
	westeurope: "nbg1",
	westus2: "hil",
};

/**
 * A location as a Hetzner location: itself, or for an Azure region the
 * Hetzner location of the same area. For clients built before the Azure
 * regions (they parse location ids strictly; see `dtoForClient`).
 */
export function hetznerAreaOf(location: LocationId): HetznerLocationId {
	return isAzureLocation(location) ? AZURE_HETZNER_AREA[location] : location;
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
 * Hetzner charges different prices per location, so plan prices follow
 * (an Azure region is billed at its zone's prices; the first location of
 * every zone is a Hetzner one, which `zoneLocation` costs the zone on):
 * the prices in `PLANS` are the Europe base (costed on Nuremberg and
 * Falkenstein, the most expensive EU locations; Helsinki is cheaper for
 * us), and every other zone multiplies them by Hetzner's own price ratio
 * for the plan's server there (`locationPriceRatio` in
 * `hetzner-offers.ts`).
 */
export const PRICE_ZONES: Record<PriceZoneId, PriceZone> = {
	eu: {
		id: "eu",
		locations: [...EU_LOCATIONS, "swedencentral", "westeurope"],
		name: "Europe",
	},
	/**
	 * Asia-Pacific: Hetzner Singapore and the Azure regions of Asia and
	 * Australia (the zone keeps its name: Polar's meters are named after it).
	 */
	sin: {
		id: "sin",
		locations: [
			"sin",
			"southeastasia",
			"eastasia",
			"malaysiawest",
			"indonesiacentral",
			"japaneast",
			"centralindia",
			"australiaeast",
		],
		name: "Singapore",
	},
	/** Hetzner sells only the first CPX generation in the US. */
	us: {
		id: "us",
		locations: ["ash", "hil", "eastus", "northcentralus", "westus2"],
		name: "United States",
	},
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
 * (`spark`), other zones add the zone (`spark-sin`, `spark-us`). A plan
 * with one price everywhere has one product, its own slug.
 */
export function planZoneSlug(
	plan: { polarSlug: string },
	zone: PriceZoneId
): string {
	return zone === BASE_PRICE_ZONE || isFlatPricePlan(plan.polarSlug)
		? plan.polarSlug
		: `${plan.polarSlug}-${zone}`;
}
