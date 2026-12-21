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
 * Small CX23, Medium CX33, Large CX43, Extra Large CX53.
 */
export const PAID_HETZNER_SERVER_TYPES: Partial<Record<PlanId, string>> = {
	blaze: "cx43",
	colossus: "cx53",
	ember: "cx33",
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
