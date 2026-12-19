import type { AzureLocationId } from "./locations";
import {
	OVH_VPS_DATACENTERS,
	OVH_VPS_VALUE_PLANS,
	ovhTrafficFits,
} from "./ovh";
import { type PlanId, PlanIdSchema } from "./plans";

/**
 * Issue #99: where a Value server's capacity comes from, per Alchemy
 * location, in order. The first source that is available wins.
 *
 * - EU and UK: OVH VPS in Germany, France or the UK, then netcup.
 * - US: OVH VPS in Virginia or Oregon (whichever is in stock, nearest
 *   first), then netcup Manassas.
 * - Singapore, Australia and India: OVH VPS only while it is in stock and
 *   the server's traffic fits the datacenter's monthly cap
 *   (`ovhTrafficFits`); otherwise Azure.
 * - Japan: Azure only.
 *
 * Azure Spot is the last Value source everywhere, so Value keeps selling
 * while OVH is off (`VALUE_OVH_ENABLED`, off by default: OVH bills outside
 * the Azure credit). netcup has no driver and no public stock answer: it
 * is listed so the order is on record, and is never available
 * (`no-driver`). Regular Azure capacity is the Performance tier,
 * always in stock, and not a Value source.
 */

export type ValueSourceStep =
	/** OVH VPS in one of these datacenters (`OVH_VPS_DATACENTERS`), nearest first. */
	| { datacenters: readonly string[]; source: "ovh-vps" }
	/** netcup in this datacenter: no driver yet, never available. */
	| { datacenter: string; source: "netcup" }
	/** An Azure Spot VM in the location (the live check in the API). */
	| { source: "azure-spot" };

const OVH_EU = {
	datacenters: ["DE", "GRA", "SBG", "UK"],
	source: "ovh-vps",
} as const;
const NETCUP_EU = { datacenter: "Nuremberg", source: "netcup" } as const;
const NETCUP_US = { datacenter: "Manassas", source: "netcup" } as const;
const AZURE = { source: "azure-spot" } as const;
const ovh = (...datacenters: string[]) =>
	({ datacenters, source: "ovh-vps" }) as const;

/** The Value sources of each location, in order. */
export const VALUE_SOURCE_ORDER: Readonly<
	Record<AzureLocationId, readonly ValueSourceStep[]>
> = {
	australiaeast: [ovh("SYD"), AZURE],
	centralindia: [ovh("YNM"), AZURE],
	eastasia: [ovh("SGP"), AZURE],
	eastus: [ovh("US-EAST-VA", "US-WEST-OR"), NETCUP_US, AZURE],
	indonesiacentral: [ovh("SGP"), AZURE],
	japaneast: [AZURE],
	malaysiawest: [ovh("SGP"), AZURE],
	northcentralus: [ovh("US-EAST-VA", "US-WEST-OR"), NETCUP_US, AZURE],
	southeastasia: [ovh("SGP"), AZURE],
	swedencentral: [OVH_EU, NETCUP_EU, AZURE],
	westeurope: [OVH_EU, NETCUP_EU, AZURE],
	westus2: [ovh("US-WEST-OR", "US-EAST-VA"), NETCUP_US, AZURE],
};

/** Why a source was passed over. */
export type ValueSourceSkip =
	/** OVH is switched off (`VALUE_OVH_ENABLED`). */
	| "off"
	/** The plan has no model there. */
	| "no-plan"
	/** No datacenter of the step has it in stock (a failed stock read counts). */
	| "out-of-stock"
	/** In stock only where the monthly traffic cap does not fit the server. */
	| "traffic"
	/** No driver (netcup). */
	| "no-driver";

export type ValueSourceChoice =
	| { datacenter: string; source: "ovh-vps" }
	| { source: "azure-spot" };

export interface ValueSourceInputs {
	/** Azure Spot of the plan's Value size is in stock in the location. */
	azureSpotInStock: boolean;
	/** The server's estimated monthly traffic, GB; null when unknown. */
	estimatedMonthlyGb: number | null;
	/** OVH is switched on. */
	ovhEnabled: boolean;
	/** The OVH datacenters that have the plan's VPS model in stock (Linux). */
	ovhInStock: ReadonlySet<string>;
}

export interface ValueSourceDecision {
	/** The source a new Value server gets; null: Value is sold out there. */
	choice: ValueSourceChoice | null;
	/** The sources before it that were passed over, and why. */
	skipped: { reason: ValueSourceSkip; source: ValueSourceStep["source"] }[];
}

function ovhStep(
	step: Extract<ValueSourceStep, { source: "ovh-vps" }>,
	planId: PlanId | null,
	inputs: ValueSourceInputs
): ValueSourceChoice | ValueSourceSkip {
	if (!inputs.ovhEnabled) {
		return "off";
	}
	const plan = planId ? OVH_VPS_VALUE_PLANS[planId] : undefined;
	if (!plan) {
		return "no-plan";
	}
	const inStock = step.datacenters.filter((name) =>
		inputs.ovhInStock.has(name)
	);
	if (inStock.length === 0) {
		return "out-of-stock";
	}
	const fits = inStock.find(
		(name) =>
			OVH_VPS_DATACENTERS[name] !== undefined &&
			(!OVH_VPS_DATACENTERS[name].trafficCapped ||
				ovhTrafficFits(plan, inputs.estimatedMonthlyGb))
	);
	return fits ? { datacenter: fits, source: "ovh-vps" } : "traffic";
}

/** The Value source of a plan in a location, walking {@link VALUE_SOURCE_ORDER}. */
export function chooseValueSource(
	location: AzureLocationId,
	planId: string,
	inputs: ValueSourceInputs
): ValueSourceDecision {
	const plan = PlanIdSchema.safeParse(planId);
	const skipped: ValueSourceDecision["skipped"] = [];
	for (const step of VALUE_SOURCE_ORDER[location]) {
		let outcome: ValueSourceChoice | ValueSourceSkip;
		if (step.source === "ovh-vps") {
			outcome = ovhStep(step, plan.success ? plan.data : null, inputs);
		} else if (step.source === "netcup") {
			outcome = "no-driver";
		} else {
			outcome = inputs.azureSpotInStock ? AZURE : "out-of-stock";
		}
		if (typeof outcome !== "string") {
			return { choice: outcome, skipped };
		}
		skipped.push({ reason: outcome, source: step.source });
	}
	return { choice: null, skipped };
}
