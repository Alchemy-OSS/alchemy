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
	"extra-large": { fallback: "b2-60", primary: "c3-32" },
	inferno: { fallback: "b2-30", primary: "b3-16" },
	large: { fallback: "b2-60", primary: "c3-32" },
	medium: { fallback: "b2-15", primary: "c3-8" },
	"medium-plus": { fallback: "b2-30", primary: "c3-16" },
	small: { fallback: "b2-7", primary: "c3-4" },
	spark: { fallback: "b2-7", primary: "c3-4" },
	titan: { fallback: "b2-60", primary: "b3-32" },
};

/** Flavors to try for a plan, in order (primary, then the fallback). */
export function ovhFlavorsFor(planId: PlanId): string[] {
	const entry = OVH_PLAN_FLAVORS[planId];
	return [entry.primary, entry.fallback];
}

// ---------------------------------------------------------------------------
// OVHcloud VPS: a read-only Value stock source (issue #99)
// ---------------------------------------------------------------------------

/**
 * OVH VPS is a capacity source of the Value tier in the design (the order
 * per location is `VALUE_SOURCE_ORDER` in ./value-sources.ts). It bills
 * outside the Azure credit, so it is off unless `VALUE_OVH_ENABLED` turns
 * it on, and then only OVH's public stock answer is read
 * (`GET /vps/order/rule/datacenter`, no key). An OVH order may only ever
 * follow a customer payment that has cleared
 * (`apps/server/src/services/value-ovh.ts`).
 */

/** OVH subsidiaries whose stock answer lists the datacenters below. */
export type OvhVpsSubsidiary = "FR" | "SG" | "US";

/** The OVH API that answers each subsidiary (`OVH_API_URLS` in the server). */
export const OVH_VPS_SUBSIDIARY_API: Readonly<
	Record<OvhVpsSubsidiary, "ca" | "eu" | "us">
> = { FR: "eu", SG: "ca", US: "us" };

export interface OvhVpsDatacenter {
	/** The subsidiary whose stock answer lists the datacenter. */
	subsidiary: OvhVpsSubsidiary;
	/**
	 * Monthly traffic is capped there (Asia-Pacific): past the cap the VPS
	 * drops to 10 Mbps, so Value goes there only when {@link ovhTrafficFits}.
	 * The EU and US datacenters have no cap.
	 */
	trafficCapped: boolean;
}

/** The datacenters (`datacenters[].datacenter`) Value may use. */
export const OVH_VPS_DATACENTERS: Readonly<Record<string, OvhVpsDatacenter>> = {
	DE: { subsidiary: "FR", trafficCapped: false },
	GRA: { subsidiary: "FR", trafficCapped: false },
	SBG: { subsidiary: "FR", trafficCapped: false },
	SGP: { subsidiary: "SG", trafficCapped: true },
	SYD: { subsidiary: "SG", trafficCapped: true },
	UK: { subsidiary: "FR", trafficCapped: false },
	"US-EAST-VA": { subsidiary: "US", trafficCapped: false },
	"US-WEST-OR": { subsidiary: "US", trafficCapped: false },
	YNM: { subsidiary: "SG", trafficCapped: true },
};

export interface OvhVpsValuePlan {
	/** The disk of the VPS model, GB. */
	diskGb: number;
	/** The extra disk the plan's storage needs (the model's disk is smaller). */
	extraDisk: { gb: number; planCode: string } | null;
	/** The VPS model's plan code. */
	planCode: string;
	/** Monthly traffic in the capped (Asia-Pacific) datacenters, GB. */
	trafficCapGb: number;
}

const EXTRA_DISK_100 = {
	gb: 100,
	planCode: "option-additional-disk-2027-100g",
};

/**
 * The VPS model of each Value plan. VPS-1 (40 GB) is below Small's 50 GB
 * and VPS-2 (75 GB) below Medium's 80 GB, so both carry the 100 GB extra
 * disk.
 */
export const OVH_VPS_VALUE_PLANS: Readonly<
	Partial<Record<PlanId, OvhVpsValuePlan>>
> = {
	ember: {
		diskGb: 75,
		extraDisk: EXTRA_DISK_100,
		planCode: "vps-2027-model2",
		trafficCapGb: 1000,
	},
	spark: {
		diskGb: 40,
		extraDisk: EXTRA_DISK_100,
		planCode: "vps-2027-model1",
		trafficCapGb: 500,
	},
};

/** The storage an OVH Value server gets, GB (model disk plus extra disk). */
export function ovhVpsStorageGb(plan: OvhVpsValuePlan): number {
	return plan.diskGb + (plan.extraDisk?.gb ?? 0);
}

/** The share of a capped datacenter's monthly traffic a server may expect to use. */
export const OVH_TRAFFIC_FIT_RATIO = 0.7;

/**
 * Whether a server's traffic fits a capped (Asia-Pacific) datacenter: its
 * estimated monthly traffic is at most {@link OVH_TRAFFIC_FIT_RATIO} of the
 * plan's cap. An unknown estimate does not fit (the server goes to Azure).
 */
export function ovhTrafficFits(
	plan: Pick<OvhVpsValuePlan, "trafficCapGb">,
	estimatedMonthlyGb: number | null | undefined
): boolean {
	return (
		typeof estimatedMonthlyGb === "number" &&
		Number.isFinite(estimatedMonthlyGb) &&
		estimatedMonthlyGb >= 0 &&
		estimatedMonthlyGb <= plan.trafficCapGb * OVH_TRAFFIC_FIT_RATIO
	);
}

/**
 * The datacenters an OVH stock answer lists as in stock for Linux. Only
 * `linuxStatus: "available"` counts; anything else, or an answer of
 * another shape, is out of stock.
 */
export function parseOvhVpsStock(body: unknown): Set<string> {
	const rows = (body as { datacenters?: unknown } | null)?.datacenters;
	if (!Array.isArray(rows)) {
		return new Set();
	}
	return new Set(
		rows
			.filter(
				(row): row is { datacenter: string; linuxStatus: string } =>
					typeof row?.datacenter === "string" && row.linuxStatus === "available"
			)
			.map((row) => row.datacenter)
	);
}
