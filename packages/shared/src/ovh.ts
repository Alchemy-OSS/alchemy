import type { PlanId } from "./plans";

/**
 * OVHcloud Public Cloud flavors of the game plans (`PROVISIONER_DRIVER=ovh`).
 * Every flavor and its vCPU and RAM come from the public OVH order
 * catalogs. Plans and prices are unchanged: a plan runs on the cheapest
 * gen3 flavor with at least its vCPU and RAM, or on a gen2 fallback when
 * that flavor is out of stock in the region.
 */

/** vCPU and RAM of a flavor, as the OVH catalog lists it. */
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
	 * counterpart of the Hetzner capacity fallback): a gen2 flavor every
	 * OVH region lists.
	 */
	fallback: string;
	/** The cheapest gen3 flavor with at least the plan's vCPU and RAM. */
	primary: string;
}

/** The one plan to flavor table. */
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
