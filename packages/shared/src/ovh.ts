import { z } from "zod";

import type { PlanId } from "./plans";

/**
 * OVHcloud Public Cloud as the second provider: its locations, API
 * endpoints and the plan to flavor table. A leaf module (no runtime import
 * of `./plans`), so `./plans` can build its location table from it.
 *
 * Every region code and flavor below comes from the public OVH order
 * catalogs (`GET /order/catalog/public/cloud`, read 30 Nov 2026): the FR
 * and CA catalogs list the EU, Canada and APAC instance regions, the US
 * catalog lists the two US regions. An OVH account lives on one API
 * endpoint and only sees that endpoint's regions.
 */

/** Location ids of the OVH regions (prefixed: `hil` is already Hetzner's). */
export const OVH_LOCATION_IDS = [
	"ovh-gra",
	"ovh-sbg",
	"ovh-lon",
	"ovh-bhs",
	"ovh-vin",
	"ovh-hil",
	"ovh-sgp",
	"ovh-syd",
] as const;
export type OvhLocationId = (typeof OVH_LOCATION_IDS)[number];

/** The OVH API endpoint an account belongs to (`OVH_ENDPOINT`). */
export const OvhEndpointSchema = z.enum(["eu", "ca", "us"]);
export type OvhEndpoint = z.infer<typeof OvhEndpointSchema>;

/** Base URL of each OVH API endpoint (the paths of `cloud.json` follow it). */
export const OVH_API_BASE_URL: Record<OvhEndpoint, string> = {
	ca: "https://ca.api.ovh.com/1.0",
	eu: "https://eu.api.ovh.com/1.0",
	us: "https://api.us.ovhcloud.com/1.0",
};

export interface OvhRegionInfo {
	city: string;
	country: string;
	/** Endpoints whose accounts can create instances in the region. */
	endpoints: readonly OvhEndpoint[];
	flag: string;
	/** Host the ping test measures latency against (tested by Infra, 30 Nov 2026). */
	pingHost: string;
	/** The OVH Public Cloud region code (`region` in the API). */
	region: string;
}

const EU_AND_CA: readonly OvhEndpoint[] = ["eu", "ca"];
const US_ONLY: readonly OvhEndpoint[] = ["us"];

export const OVH_REGIONS: Record<OvhLocationId, OvhRegionInfo> = {
	"ovh-bhs": {
		city: "Beauharnois, QC",
		country: "Canada",
		endpoints: EU_AND_CA,
		flag: "🇨🇦",
		pingHost: "bhs.proof.ovh.ca",
		region: "BHS5",
	},
	"ovh-gra": {
		city: "Gravelines",
		country: "France",
		endpoints: EU_AND_CA,
		flag: "🇫🇷",
		pingHost: "gra.proof.ovh.net",
		region: "GRA7",
	},
	"ovh-hil": {
		city: "Hillsboro, OR",
		country: "USA",
		endpoints: US_ONLY,
		flag: "🇺🇸",
		pingHost: "hil.proof.ovh.us",
		region: "US-WEST-OR-1",
	},
	"ovh-lon": {
		city: "London",
		country: "United Kingdom",
		endpoints: EU_AND_CA,
		flag: "🇬🇧",
		pingHost: "eri.proof.ovh.net",
		region: "UK1",
	},
	"ovh-sbg": {
		city: "Strasbourg",
		country: "France",
		endpoints: EU_AND_CA,
		flag: "🇫🇷",
		pingHost: "sbg.proof.ovh.net",
		region: "SBG5",
	},
	"ovh-sgp": {
		city: "Singapore",
		country: "Singapore",
		endpoints: EU_AND_CA,
		flag: "🇸🇬",
		pingHost: "sgp.proof.ovh.net",
		region: "SGP1",
	},
	"ovh-syd": {
		city: "Sydney",
		country: "Australia",
		endpoints: EU_AND_CA,
		flag: "🇦🇺",
		pingHost: "syd.proof.ovh.net",
		region: "SYD1",
	},
	"ovh-vin": {
		city: "Vint Hill, VA",
		country: "USA",
		endpoints: US_ONLY,
		flag: "🇺🇸",
		pingHost: "vin.proof.ovh.us",
		region: "US-EAST-VA-1",
	},
};

/** Whether a location id is an OVH region. */
export function isOvhLocation(location: string): location is OvhLocationId {
	return (OVH_LOCATION_IDS as readonly string[]).includes(location);
}

/** OVH locations an account on `endpoint` can create instances in. */
export function ovhLocationsFor(endpoint: OvhEndpoint): OvhLocationId[] {
	return OVH_LOCATION_IDS.filter((id) =>
		OVH_REGIONS[id].endpoints.includes(endpoint)
	);
}

/** vCPU and RAM of a flavor, as the OVH catalog lists it (`blobs.technical`). */
export interface OvhFlavorSpec {
	ramGb: number;
	vcpus: number;
}

/** Every flavor the plan table uses (catalog `cpu.cores` and `memory.size`). */
export const OVH_FLAVOR_SPECS: Record<string, OvhFlavorSpec> = {
	"b2-7": { ramGb: 7, vcpus: 2 },
	"b2-15": { ramGb: 15, vcpus: 4 },
	"b2-30": { ramGb: 30, vcpus: 8 },
	"b2-60": { ramGb: 60, vcpus: 16 },
	"b3-16": { ramGb: 16, vcpus: 4 },
	"b3-32": { ramGb: 32, vcpus: 8 },
	"c3-4": { ramGb: 4, vcpus: 2 },
	"c3-8": { ramGb: 8, vcpus: 4 },
	"c3-16": { ramGb: 16, vcpus: 8 },
	"c3-32": { ramGb: 32, vcpus: 16 },
};

export interface OvhPlanFlavors {
	/**
	 * Used when the primary flavor is out of stock in the region (the OVH
	 * counterpart of the Hetzner CPX capacity fallback): a gen2 flavor the
	 * catalogs list in every OVH location above.
	 */
	fallback: string;
	/** The cheapest gen3 flavor with at least the plan's vCPU and RAM. */
	primary: string;
}

/**
 * The one plan to flavor table. Each flavor has at least the plan's vCPU
 * and RAM; prices and plans are unchanged (OVH costs differ from Hetzner's,
 * see the OVH self-hosting page).
 */
export const OVH_PLAN_FLAVORS: Record<PlanId, OvhPlanFlavors> = {
	blaze: { fallback: "b2-30", primary: "c3-16" },
	colossus: { fallback: "b2-60", primary: "c3-32" },
	ember: { fallback: "b2-15", primary: "c3-8" },
	inferno: { fallback: "b2-30", primary: "b3-16" },
	spark: { fallback: "b2-7", primary: "c3-4" },
	titan: { fallback: "b2-60", primary: "b3-32" },
};

/** Flavors to try for a plan, in order (primary, then the fallback). */
export function ovhFlavorsFor(planId: PlanId): string[] {
	const entry = OVH_PLAN_FLAVORS[planId];
	return [entry.primary, entry.fallback];
}
