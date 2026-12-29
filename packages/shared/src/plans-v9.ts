import type { HetznerOffer } from "./hetzner-offers";
import {
	AZURE_LOCATION_IDS,
	HETZNER_LOCATION_IDS,
	type LocationId,
	PRICE_ZONES,
	type PriceZoneId,
} from "./locations";
import type { V9PlanId } from "./plan-ids";
import type { Plan } from "./plans";

/**
 * Plans v9 (issue #4): the always-on monthly lineup, on sale only with
 * `PLANS_V9_ON_SALE` (`./plans-v9-switch`).
 *
 * - Hosts: Hetzner Cloud CX in the EU and OVH VPS everywhere
 *   (`./paid-hosts`, picked when the first payment clears). Every price
 *   clears the sale floor on every host the plan can be placed on
 *   (`./plan-floors`).
 * - One price in every region (Europe, the US, Canada, Asia-Pacific): one
 *   Polar product per plan, its slug the plan id (`isFlatPricePlan`).
 * - Sold monthly only. Hourly selling is Flex (`./flex`); the hourly rates
 *   here are the monthly price spread over 730 hours (a full month comes
 *   to the monthly price), asleep the same, because both hosts bill the
 *   whole month whether the server runs or not.
 *
 * Once these are on sale, the plans before are closed to new servers and
 * keep their prices and Polar products for the servers already on them.
 */

/**
 * A plan's machine in each price zone, in the shape of a Hetzner offer
 * (`planOfferIn` reads it like one): Hetzner CX where the plan goes to
 * Hetzner first (Europe), else the OVH VPS model (`vps-2027-model<n>`).
 * EUR excluding VAT; the US OVH VPS is priced in USD by OVH (VPS-1 $5.35,
 * VPS-2 $10.00), converted back at 1.10 here. OVH VPS traffic is
 * unmetered in Europe and North America (listed as Hetzner's 20 TB so the
 * plans read alike) and 1 to 3 TB in Asia-Pacific.
 */
const vps = (
	model: 1 | 2 | 3 | 4,
	monthlyEur: number,
	includedTrafficTb: number
): HetznerOffer => ({
	diskGb: [40, 75, 100, 200][model - 1] ?? 0,
	hourlyEur: monthlyEur / 730,
	includedTrafficTb,
	monthlyEur,
	serverType: `vps-2027-model${model}`,
	vcpu: [2, 4, 6, 8][model - 1] ?? 0,
});

const cx = (
	serverType: string,
	monthlyEur: number,
	hourlyEur: number,
	specs: Pick<HetznerOffer, "diskGb" | "vcpu">
): HetznerOffer => ({
	...specs,
	hourlyEur,
	includedTrafficTb: 20,
	monthlyEur,
	serverType,
});

const cx53 = cx("cx53", 29.99, 0.0481, { diskGb: 320, vcpu: 16 });

/** Prices read 21 Dec 2026 (OVH order catalogue, Hetzner's price page). */
export const V9_PLAN_OFFERS: Record<
	V9PlanId,
	Record<PriceZoneId, HetznerOffer>
> = {
	// Not sold outside Europe (its `locations`); the zones repeat the EU type.
	"extra-large": { eu: cx53, sin: cx53, us: cx53 },
	large: {
		eu: vps(4, 23.49, 20),
		sin: vps(4, 23.49, 3),
		us: vps(4, 23.49, 20),
	},
	medium: {
		eu: cx("cx33", 8.99, 0.0144, { diskGb: 80, vcpu: 4 }),
		sin: vps(2, 8.49, 2),
		us: vps(2, 9.1, 20),
	},
	"medium-plus": {
		eu: vps(3, 12.24, 20),
		sin: vps(3, 12.24, 2),
		us: vps(3, 12.24, 20),
	},
	small: { eu: vps(1, 4.49, 20), sin: vps(1, 4.49, 1), us: vps(1, 4.87, 20) },
};

const EVERYWHERE: LocationId[] = [
	...HETZNER_LOCATION_IDS,
	...AZURE_LOCATION_IDS,
];

/** The Europe machine facts of a v9 plan, as `europeServer` gives the others. */
function server(
	id: V9PlanId,
	locations: readonly LocationId[]
): Pick<
	Plan,
	"diskGb" | "hetznerServerType" | "includedTrafficTb" | "locations" | "vcpu"
> {
	const offer = V9_PLAN_OFFERS[id].eu;
	return {
		diskGb: offer.diskGb,
		hetznerServerType: offer.serverType,
		includedTrafficTb: offer.includedTrafficTb,
		locations: [...locations],
		vcpu: offer.vcpu,
	};
}

/** Monthly price spread over 730 hours, up to the 0.1¢ step. */
const hourly = (monthlyCents: number): number =>
	Math.ceil((monthlyCents / 730) * 10) / 10;

const prices = (monthlyCents: number) => ({
	priceHibernatedHourlyCents: hourly(monthlyCents),
	priceHourlyCents: hourly(monthlyCents),
	priceMonthlyCents: monthlyCents,
});

/**
 * The lineup. Storage fits the OVH model's own disk (no extra disk is
 * ordered) and the Hetzner Volume the floor is costed with.
 */
export const V9_PLANS: Record<V9PlanId, Plan> = {
	"extra-large": {
		...server("extra-large", PRICE_ZONES.eu.locations),
		...prices(5999),
		backupRetentionDays: 30,
		backupSlots: 20,
		dedicatedCpu: false,
		highlight: false,
		id: "extra-large",
		memoryMb: 32_768,
		metricsRetentionDays: 30,
		name: "Extra Large",
		polarSlug: "extra-large",
		recommendedFor: ["minecraft-java", "cs2"],
		sellable: true,
		volumeGb: 160,
	},
	large: {
		...server("large", EVERYWHERE),
		...prices(4999),
		backupRetentionDays: 30,
		backupSlots: 10,
		dedicatedCpu: false,
		highlight: false,
		id: "large",
		memoryMb: 24_576,
		metricsRetentionDays: 30,
		name: "Large",
		polarSlug: "large",
		recommendedFor: ["minecraft-java", "cs2"],
		sellable: true,
		volumeGb: 160,
	},
	medium: {
		...server("medium", EVERYWHERE),
		...prices(1999),
		backupRetentionDays: 14,
		backupSlots: 5,
		dedicatedCpu: false,
		highlight: true,
		id: "medium",
		memoryMb: 8192,
		metricsRetentionDays: 30,
		name: "Medium",
		polarSlug: "medium",
		recommendedFor: ["minecraft-java", "tf2"],
		sellable: true,
		volumeGb: 60,
	},
	"medium-plus": {
		...server("medium-plus", EVERYWHERE),
		...prices(2799),
		backupRetentionDays: 14,
		backupSlots: 5,
		dedicatedCpu: false,
		highlight: false,
		id: "medium-plus",
		memoryMb: 12_288,
		metricsRetentionDays: 30,
		name: "Medium Plus",
		polarSlug: "medium-plus",
		recommendedFor: ["minecraft-java"],
		sellable: true,
		volumeGb: 80,
	},
	small: {
		...server("small", EVERYWHERE),
		...prices(999),
		backupRetentionDays: 7,
		backupSlots: 3,
		dedicatedCpu: false,
		highlight: false,
		id: "small",
		memoryMb: 4096,
		metricsRetentionDays: 14,
		name: "Small",
		polarSlug: "small",
		recommendedFor: ["minecraft-java", "minecraft-bedrock", "tf2"],
		sellable: true,
		volumeGb: 30,
	},
};
