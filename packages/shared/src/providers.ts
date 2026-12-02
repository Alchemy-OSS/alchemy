import { z } from "zod";

import {
	isOvhLocation,
	OVH_REGIONS,
	type OvhEndpoint,
	type OvhLocationId,
} from "./ovh";
import {
	type HETZNER_LOCATION_IDS,
	isLocationOpen,
	LOCATION_LIST,
	LOCATIONS,
	type LocationId,
	LocationIdSchema,
	type LocationInfo,
} from "./plans";

/**
 * Cloud providers (Hetzner since v1, OVHcloud Public Cloud since v8).
 * Every location belongs to one provider (`LocationInfo.provider`); the
 * provisioner runs a job with the driver of the server's location.
 */
export const CloudProviderSchema = z.enum(["hetzner", "ovh"]);
export type CloudProvider = z.infer<typeof CloudProviderSchema>;

export type HetznerLocationId = (typeof HETZNER_LOCATION_IDS)[number];

/** The provider that runs servers in a location. */
export function providerOf(location: LocationId): CloudProvider {
	return LOCATIONS[location].provider;
}

/**
 * Provider features that exist on Hetzner but not on every provider.
 * `staticIp`: the Static IP + wake-on-connect add-on (a Floating IP that
 * moves to a waker while asleep). OVH Public Cloud cannot create a movable
 * IPv4 through its project API (failover IPs are ordered separately and
 * floating IPs need a private network with a gateway), so the add-on, and
 * with it auto-wake, is not offered in OVH locations.
 */
export const ProviderFeatureSchema = z.enum(["staticIp"]);
export type ProviderFeature = z.infer<typeof ProviderFeatureSchema>;

const PROVIDER_FEATURES: Record<
	CloudProvider,
	Record<ProviderFeature, boolean>
> = {
	hetzner: { staticIp: true },
	ovh: { staticIp: false },
};

/** The one availability check for provider features (API, panel, docs). */
export function locationOffers(
	feature: ProviderFeature,
	location: LocationId
): boolean {
	return PROVIDER_FEATURES[providerOf(location)][feature];
}

/** What the control plane has turned on (only OVH is optional). */
export interface ProviderSettings {
	/** The endpoint of the configured OVH account; null while OVH is off. */
	ovhEndpoint: OvhEndpoint | null;
}

/** Providers when only Hetzner runs (OVH off, the default). */
export const HETZNER_ONLY: ProviderSettings = { ovhEndpoint: null };

/**
 * Whether new servers can be created in a location: a Hetzner launch
 * location, or an OVH region the configured OVH account can use.
 */
export function isLocationOpenWith(
	location: LocationId,
	providers: ProviderSettings
): boolean {
	if (isOvhLocation(location)) {
		return (
			providers.ovhEndpoint !== null &&
			OVH_REGIONS[location].endpoints.includes(providers.ovhEndpoint)
		);
	}
	return isLocationOpen(location);
}

/** Every location open for new servers, in `LocationIdSchema` order. */
export function openLocations(providers: ProviderSettings): LocationId[] {
	return LocationIdSchema.options.filter((location) =>
		isLocationOpenWith(location, providers)
	);
}

/**
 * The location list as the catalog serves it: OVH regions are open
 * (`comingSoon: false`) only while OVH is configured for their endpoint.
 */
export function locationListFor(providers: ProviderSettings): LocationInfo[] {
	return LOCATION_LIST.map((location) =>
		location.provider === "ovh"
			? {
					...location,
					comingSoon: !isLocationOpenWith(location.id, providers),
				}
			: location
	);
}

/**
 * The Hetzner location shown to clients without the `locations-ovh`
 * capability for a server in an OVH region (closest continent; display
 * only, like `legacyPlanId`).
 */
const LEGACY_LOCATION: Record<OvhLocationId, HetznerLocationId> = {
	"ovh-bhs": "ash",
	"ovh-gra": "fsn1",
	"ovh-hil": "hil",
	"ovh-lon": "fsn1",
	"ovh-sbg": "fsn1",
	"ovh-sgp": "sin",
	"ovh-syd": "sin",
	"ovh-vin": "ash",
};

/** A location id old clients can parse (OVH regions map to a Hetzner one). */
export function legacyLocationId(location: LocationId): HetznerLocationId {
	return isOvhLocation(location)
		? LEGACY_LOCATION[location]
		: (location as HetznerLocationId);
}
