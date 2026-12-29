import {
	EU_LOCATIONS,
	type HetznerLocationId,
	hetznerAreaOf,
	type LocationId,
	priceZoneOf,
} from "./locations";
import { PLANS, type PlanId } from "./plans";

/**
 * Where a paid always-on server runs when it is not on the platform's own
 * cloud (issue #115): Hetzner Cloud CX servers in the EU, and OVH VPS
 * (#116) everywhere else and when Hetzner is out of stock. The host is
 * picked when the customer's payment clears and kept on the server
 * (`host`); its machine is only created by the deploy job that follows.
 */

export const PAID_HOST_PROVIDERS = ["hetzner-cloud", "ovh-vps"] as const;
export type PaidHostProvider = (typeof PAID_HOST_PROVIDERS)[number];

/**
 * The CX server type of each sellable plan on Hetzner Cloud (EU only):
 * Small CX23, Medium CX33, Large CX43, Extra Large CX53. Of the v9 plans
 * only Medium and Extra Large go to Hetzner; the others run on OVH VPS.
 */
export const PAID_HETZNER_SERVER_TYPES: Partial<Record<PlanId, string>> = {
	blaze: "cx43",
	colossus: "cx53",
	ember: "cx33",
	"extra-large": "cx53",
	medium: "cx33",
	spark: "cx23",
};

/** RAM of each CX type in MB (Hetzner's spec sheet, 21 Dec 2026). */
export const HETZNER_CX_MEMORY_MB: Record<string, number> = {
	cx23: 4096,
	cx33: 8192,
	cx43: 16_384,
	cx53: 32_768,
};

/**
 * The plan's CX type on Hetzner Cloud; null when the plan is not sold
 * there, or when the type has less RAM than the plan promises (a Large of
 * 24 GB does not fit a 16 GB CX43 and goes to OVH instead).
 */
export function paidHetznerServerType(planId: string): string | null {
	const type = PAID_HETZNER_SERVER_TYPES[planId as PlanId];
	const plan = PLANS[planId as PlanId];
	if (!(type && plan)) {
		return null;
	}
	return (HETZNER_CX_MEMORY_MB[type] ?? 0) >= plan.memoryMb ? type : null;
}

const isEuHetzner = (location: string): location is HetznerLocationId =>
	(EU_LOCATIONS as readonly string[]).includes(location);

/**
 * The Hetzner locations to try for a server sold in `location`, nearest
 * first (its Hetzner area, then the other allowed EU locations); empty
 * outside the EU price zone.
 */
export function paidHetznerLocationsFor(
	location: LocationId,
	allowed: readonly string[]
): HetznerLocationId[] {
	if (priceZoneOf(location).id !== "eu") {
		return [];
	}
	const usable = allowed.filter(isEuHetzner);
	const area = hetznerAreaOf(location);
	return usable.includes(area)
		? [area, ...usable.filter((candidate) => candidate !== area)]
		: usable;
}

// ---------------------------------------------------------------------------
// OVH VPS, monthly (issue #116)
// ---------------------------------------------------------------------------

/** A VPS model of OVH's 2027 range (public order catalogue, 21 Dec 2026). */
export interface OvhVpsModel {
	diskGb: number;
	memoryMb: number;
	planCode: string;
	vcpus: number;
}

/** VPS-1 to VPS-4, smallest first. */
export const OVH_VPS_MODELS: readonly OvhVpsModel[] = [
	{ diskGb: 40, memoryMb: 4096, planCode: "vps-2027-model1", vcpus: 2 },
	{ diskGb: 75, memoryMb: 8192, planCode: "vps-2027-model2", vcpus: 4 },
	{ diskGb: 100, memoryMb: 12_288, planCode: "vps-2027-model3", vcpus: 6 },
	{ diskGb: 200, memoryMb: 24_576, planCode: "vps-2027-model4", vcpus: 8 },
];

/** The additional disk ordered when the model's disk is below the plan's storage. */
export const OVH_VPS_EXTRA_DISK = {
	gb: 100,
	planCode: "option-additional-disk-2027-100g",
} as const;

export interface PaidOvhVps {
	extraDisk: typeof OVH_VPS_EXTRA_DISK | null;
	model: OvhVpsModel;
}

/**
 * The VPS of a plan: the smallest model with at least the plan's RAM
 * (Small VPS-1, Medium VPS-2, Large VPS-4), with the extra disk when its
 * own disk is below the plan's storage. Null for dedicated-CPU plans and
 * plans above VPS-4 (Extra Large runs in the EU only, on CX53).
 */
export function paidOvhVps(planId: string): PaidOvhVps | null {
	const plan = PLANS[planId as PlanId];
	if (!plan || plan.dedicatedCpu) {
		return null;
	}
	const model = OVH_VPS_MODELS.find((entry) => entry.memoryMb >= plan.memoryMb);
	if (!model) {
		return null;
	}
	return {
		extraDisk: model.diskGb < plan.volumeGb ? OVH_VPS_EXTRA_DISK : null,
		model,
	};
}

/**
 * OVH VPS datacenters nearest first, by area (the order API's
 * `vps_datacenter` values): Europe, North America (US and Canada) and
 * Asia-Pacific (Singapore, Sydney, Mumbai).
 */
const OVH_NEAREST = {
	asia: ["SGP", "SYD"],
	au: ["SYD", "SGP"],
	de: ["DE", "SBG", "GRA", "UK"],
	fr: ["GRA", "SBG", "DE", "UK"],
	in: ["YNM", "SGP"],
	usEast: ["US-EAST-VA", "BHS", "US-WEST-OR"],
	usWest: ["US-WEST-OR", "US-EAST-VA", "BHS"],
} as const satisfies Record<string, readonly string[]>;

const OVH_AREA: Record<LocationId, keyof typeof OVH_NEAREST> = {
	ash: "usEast",
	australiaeast: "au",
	centralindia: "in",
	eastasia: "asia",
	eastus: "usEast",
	fsn1: "de",
	hel1: "de",
	hil: "usWest",
	indonesiacentral: "asia",
	japaneast: "asia",
	malaysiawest: "asia",
	nbg1: "de",
	northcentralus: "usEast",
	sin: "asia",
	southeastasia: "asia",
	swedencentral: "de",
	westeurope: "fr",
	westus2: "usWest",
};

/** Every datacenter code paid OVH VPS may be ordered in. */
export const OVH_VPS_DATACENTER_CODES: readonly string[] = [
	...new Set(Object.values(OVH_NEAREST).flat()),
].sort();

/**
 * The OVH datacenters to try for a server sold in `location`, nearest
 * first; `allowed` (null: all) narrows them to the account's choice.
 */
export function paidOvhDatacentersFor(
	location: LocationId,
	allowed: readonly string[] | null
): string[] {
	const area = OVH_AREA[location];
	const nearest: readonly string[] = area ? OVH_NEAREST[area] : [];
	return nearest.filter((code) => !allowed || allowed.includes(code));
}
