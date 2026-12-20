import { azurePlanSize, azureServerDiskGb } from "./azure-sizes";
import {
	grossMargin,
	HOURS_PER_MONTH,
	MIN_MONTHLY_CAP_MARGIN,
	MIN_SELLABLE_MARGIN,
	type PlanCosts,
	zonePlans,
} from "./economics";
import {
	type AzureLocationId,
	isAzureLocation,
	PRICE_ZONE_LIST,
	type PriceZone,
	type PriceZoneId,
} from "./locations";
import { PLAN_LIST, type Plan, type PlanId, planVolumeGbIn } from "./plans";
import { capMargin } from "./sale-fees";

/**
 * Issue #4: Azure costs in the never-lose-money price check. Since 9 Dec
 * 2026 customer servers run on Azure (`SERVER_CLOUD=azure`), not Hetzner,
 * so `scripts/check-unit-economics.ts` also costs every plan that has an
 * Azure size (`AZURE_PLAN_SIZES`) in every Azure region of each price
 * zone, at Azure's public list prices, and holds the zone's prices to the
 * same floors as the Hetzner gate (`economics.ts`).
 *
 * Prices: Azure Retail Prices API (https://prices.azure.com/api/retail/prices,
 * documented at https://learn.microsoft.com/rest/api/cost-management/retail-prices/azure-retail-prices),
 * read on {@link AZURE_PRICES_AS_OF}, USD, pay-as-you-go (`Consumption`):
 * - VM: Linux, products "Virtual Machines Dalsv6 Series" and "Virtual
 *   Machines Dasv6 Series" (the plan sizes since issue #101, read on
 *   2026-12-20) and "Virtual Machines Basv2 Series" (Value's regular
 *   size), per hour;
 * - OS disk: Standard SSD managed disk (`StandardSSD_LRS`, what customer
 *   VMs get), the smallest E tier that holds the system disk plus the
 *   plan's Volume ({@link azureServerDiskGb}), per month. Disk operations
 *   (fractions of a cent per 10,000) are left out;
 * - IP: Standard static public IPv4, per hour (kept while a server sleeps).
 * Egress is not costed. Re-read the prices before changing a plan's size.
 * The E15 and E20 tiers were read on 2026-12-19 for issue #100 (Large's
 * 120 GB storage needs E15; extra storage can reach E20).
 *
 * Today the Azure bill is paid from startup credit
 * ({@link AZURE_ON_STARTUP_CREDIT}): a plan below its floor at list price
 * is reported as a warning and does not fail the check. Once the credit
 * ends (or with `--azure-strict`) it fails like a Hetzner violation.
 */

/** ISO date the Azure list prices below were read. */
export const AZURE_PRICES_AS_OF = "2026-12-20";

/**
 * Whether the Azure bill is paid from startup credit. While true, prices
 * below Azure's list-price costs are warnings; set it to false when the
 * credit ends, so the check fails instead.
 */
export const AZURE_ON_STARTUP_CREDIT = true;

/** Linux pay-as-you-go VM prices per hour, USD: size, then region. */
export type AzureVmHourlyPrices = Readonly<
	Record<string, Readonly<Partial<Record<AzureLocationId, number>>>>
>;

/**
 * Linux pay-as-you-go price per hour, USD, of the sizes plans run on, as
 * read on {@link AZURE_PRICES_AS_OF}. The price watch reads the live ones
 * (`price-watch/azure-retail.ts`) and reports where they differ.
 */
export const AZURE_VM_HOURLY_USD: Readonly<
	Record<string, Readonly<Record<AzureLocationId, number>>>
> = {
	Standard_B2als_v2: {
		australiaeast: 0.0475,
		centralindia: 0.0246,
		eastasia: 0.0526,
		eastus: 0.0376,
		indonesiacentral: 0.0428,
		japaneast: 0.049,
		malaysiawest: 0.0428,
		northcentralus: 0.0376,
		southeastasia: 0.0472,
		swedencentral: 0.0389,
		westeurope: 0.0432,
		westus2: 0.0376,
	},
	Standard_B4als_v2: {
		australiaeast: 0.168,
		centralindia: 0.0872,
		eastasia: 0.186,
		eastus: 0.133,
		indonesiacentral: 0.151,
		japaneast: 0.174,
		malaysiawest: 0.151,
		northcentralus: 0.133,
		southeastasia: 0.167,
		swedencentral: 0.138,
		westeurope: 0.153,
		westus2: 0.133,
	},
	Standard_B4as_v2: {
		australiaeast: 0.19,
		centralindia: 0.0984,
		eastasia: 0.21,
		eastus: 0.15,
		indonesiacentral: 0.171,
		japaneast: 0.196,
		malaysiawest: 0.171,
		northcentralus: 0.15,
		southeastasia: 0.189,
		swedencentral: 0.156,
		westeurope: 0.173,
		westus2: 0.15,
	},
	Standard_D2als_v6: {
		australiaeast: 0.101,
		centralindia: 0.052,
		eastasia: 0.111,
		eastus: 0.0804,
		indonesiacentral: 0.0909,
		japaneast: 0.105,
		malaysiawest: 0.0909,
		northcentralus: 0.0804,
		southeastasia: 0.101,
		swedencentral: 0.086,
		westeurope: 0.0972,
		westus2: 0.0804,
	},
	Standard_D4als_v6: {
		australiaeast: 0.202,
		centralindia: 0.104,
		eastasia: 0.222,
		eastus: 0.161,
		indonesiacentral: 0.182,
		japaneast: 0.209,
		malaysiawest: 0.182,
		northcentralus: 0.161,
		southeastasia: 0.202,
		swedencentral: 0.172,
		westeurope: 0.194,
		westus2: 0.161,
	},
	Standard_D4as_v6: {
		australiaeast: 0.228,
		centralindia: 0.117,
		eastasia: 0.251,
		eastus: 0.182,
		indonesiacentral: 0.205,
		japaneast: 0.236,
		malaysiawest: 0.205,
		northcentralus: 0.182,
		southeastasia: 0.228,
		swedencentral: 0.194,
		westeurope: 0.22,
		westus2: 0.182,
	},
};

/** Standard SSD managed disk tiers: size in GiB. */
export const AZURE_STANDARD_SSD_TIERS = [
	{ gb: 32, tier: "E4" },
	{ gb: 64, tier: "E6" },
	{ gb: 128, tier: "E10" },
	{ gb: 256, tier: "E15" },
	{ gb: 512, tier: "E20" },
] as const;
export type AzureStandardSsdTier =
	(typeof AZURE_STANDARD_SSD_TIERS)[number]["tier"];

/** Standard SSD (LRS) disk price per month, USD: the same in most regions. */
const STANDARD_SSD_MONTHLY_USD: Readonly<Record<AzureStandardSsdTier, number>> =
	{ E4: 2.4, E6: 4.8, E10: 9.6, E15: 19.2, E20: 38.4 };

/** The regions whose Standard SSD prices differ from the common ones. */
const STANDARD_SSD_MONTHLY_USD_BY_REGION: Readonly<
	Partial<
		Record<AzureLocationId, Readonly<Record<AzureStandardSsdTier, number>>>
	>
> = {
	australiaeast: {
		E4: 3.264,
		E6: 6.528,
		E10: 13.056,
		E15: 26.112,
		E20: 52.224,
	},
	centralindia: { E4: 2.64, E6: 5.28, E10: 10.56, E15: 21.12, E20: 42.24 },
};

/** Standard static public IPv4 per hour, USD (the same in every region). */
export const AZURE_STATIC_IPV4_HOURLY_USD = 0.005;

/** The smallest Standard SSD tier that holds `diskGb`; null when none does. */
export function azureStandardSsdTier(
	diskGb: number
): AzureStandardSsdTier | null {
	return (
		AZURE_STANDARD_SSD_TIERS.find((tier) => tier.gb >= diskGb)?.tier ?? null
	);
}

/** A Standard SSD tier's price per month in a region, USD. */
export function azureStandardSsdMonthlyUsd(
	tier: AzureStandardSsdTier,
	region: AzureLocationId
): number {
	return (STANDARD_SSD_MONTHLY_USD_BY_REGION[region] ??
		STANDARD_SSD_MONTHLY_USD)[tier];
}

/**
 * List-price costs, in USD cents, of a plan's server in an Azure region:
 * a running hour is the VM, its static IP and the OS disk; a sleeping
 * (deallocated) hour keeps the disk and the static IP; a month runs all
 * {@link HOURS_PER_MONTH} hours. Null when the plan has no Azure size or a
 * price is missing. `vmPrices`: the VM prices to cost at (default the
 * committed list prices; the price watch passes the live ones).
 */
export function azurePlanCosts(
	plan: Pick<Plan, "id" | "volumeGb">,
	region: AzureLocationId,
	vmPrices: AzureVmHourlyPrices = AZURE_VM_HOURLY_USD
): PlanCosts | null {
	const size = azurePlanSize(plan);
	const vmHourlyUsd = size ? vmPrices[size]?.[region] : undefined;
	const tier = azureStandardSsdTier(azureServerDiskGb(plan.volumeGb));
	if (vmHourlyUsd === undefined || tier === null) {
		return null;
	}
	const diskHourly =
		(azureStandardSsdMonthlyUsd(tier, region) * 100) / HOURS_PER_MONTH;
	const ipHourly = AZURE_STATIC_IPV4_HOURLY_USD * 100;
	const runningHourly = vmHourlyUsd * 100 + ipHourly + diskHourly;
	return {
		hibernatedHourlyCents: diskHourly + ipHourly,
		monthlyCents: runningHourly * HOURS_PER_MONTH,
		runningHourlyCents: runningHourly,
	};
}

export interface AzurePlanCheck {
	/** Profit share of the monthly cap after worst-case sale fees ({@link capMargin}). */
	cap: number;
	costs: PlanCosts;
	hibernatedHourlyGross: number;
	planId: PlanId;
	/** The zone's monthly price (USD cents). */
	priceMonthlyCents: number;
	region: AzureLocationId;
	runningHourlyGross: number;
	size: string;
	zone: PriceZoneId;
}

export interface AzureViolation {
	margin: number;
	metric: "monthly_cap" | "running_hourly_gross" | "hibernated_hourly_gross";
	minimum: number;
	planId: PlanId;
	region: AzureLocationId;
	zone: PriceZoneId;
}

/** Azure regions of a price zone. */
export function zoneAzureRegions(zone: PriceZone): AzureLocationId[] {
	return zone.locations.filter(isAzureLocation);
}

/**
 * Every sellable plan with an Azure size, at its zone's prices, in every
 * Azure region of every price zone (open or not: which regions take new
 * servers is the API's runtime setting), at `vmPrices` (default the
 * committed list prices). A plan and region without a VM price is left out.
 */
export function azurePlanChecks(
	plans: readonly Plan[] = PLAN_LIST,
	zones: readonly PriceZone[] = PRICE_ZONE_LIST,
	vmPrices: AzureVmHourlyPrices = AZURE_VM_HOURLY_USD
): AzurePlanCheck[] {
	return zones.flatMap((zone) =>
		zonePlans(zone, plans)
			.filter((plan) => plan.sellable)
			.flatMap((plan) => {
				const size = azurePlanSize(plan);
				return zoneAzureRegions(zone).flatMap((region) => {
					// The zone's plan carries its first location's storage; cost the region's.
					const volumeGb = planVolumeGbIn(plan.id, region);
					const costs = azurePlanCosts({ ...plan, volumeGb }, region, vmPrices);
					if (!(size && costs)) {
						return [];
					}
					return [
						{
							cap: capMargin(plan.priceMonthlyCents, costs.monthlyCents),
							costs,
							hibernatedHourlyGross: grossMargin(
								plan.priceHibernatedHourlyCents,
								costs.hibernatedHourlyCents
							),
							planId: plan.id,
							priceMonthlyCents: plan.priceMonthlyCents,
							region,
							runningHourlyGross: grossMargin(
								plan.priceHourlyCents,
								costs.runningHourlyCents
							),
							size,
							zone: zone.id,
						},
					];
				});
			})
	);
}

/**
 * Prices below their floor at Azure list prices: the monthly cap below
 * `capMinimum` (after worst-case sale fees, as the Hetzner gate; the
 * card FX markup is kept although Azure bills in USD), the running and
 * sleeping hourly rates below `minimum` gross.
 */
export function azureViolations(
	checks: readonly AzurePlanCheck[],
	minimum: number = MIN_SELLABLE_MARGIN,
	capMinimum: number = MIN_MONTHLY_CAP_MARGIN
): AzureViolation[] {
	return checks.flatMap((check) =>
		(
			[
				["monthly_cap", check.cap, capMinimum],
				["running_hourly_gross", check.runningHourlyGross, minimum],
				["hibernated_hourly_gross", check.hibernatedHourlyGross, minimum],
			] as const
		)
			.filter(([, margin, floor]) => !(margin >= floor))
			.map(([metric, margin, floor]) => ({
				margin,
				metric,
				minimum: floor,
				planId: check.planId,
				region: check.region,
				zone: check.zone,
			}))
	);
}

const percent = (value: number): string =>
	Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : "n/a";

const dollars = (cents: number): string => `$${(cents / 100).toFixed(2)}`;

/**
 * Human-readable Azure section of the unit-economics report: one line per
 * price zone and plan with the cost range over the zone's Azure regions,
 * the worst monthly cap margin and the regions below a floor.
 */
export function azureReport(
	checks: readonly AzurePlanCheck[],
	violations: readonly AzureViolation[]
): string {
	const lines = [
		`Azure list prices (${AZURE_PRICES_AS_OF}, pay-as-you-go: VM, Standard SSD OS disk, static IPv4; egress not included)`,
		"zone plan      size               price/mo  cost/mo (cheapest-dearest)  worst cap  regions below a floor",
	];
	const groups = new Map<string, AzurePlanCheck[]>();
	for (const check of checks) {
		const key = `${check.zone} ${check.planId}`;
		groups.set(key, [...(groups.get(key) ?? []), check]);
	}
	for (const group of groups.values()) {
		const [first] = group;
		if (!first) {
			continue;
		}
		const costs = group.map((check) => check.costs.monthlyCents);
		const below = new Set(
			violations
				.filter((v) => v.zone === first.zone && v.planId === first.planId)
				.map((v) => v.region)
		);
		lines.push(
			[
				first.zone.padEnd(4),
				first.planId.padEnd(9),
				first.size.padEnd(18),
				dollars(first.priceMonthlyCents).padEnd(9),
				`${dollars(Math.min(...costs))}-${dollars(Math.max(...costs))}`.padEnd(
					27
				),
				percent(Math.min(...group.map((check) => check.cap))).padEnd(10),
				`${below.size}/${group.length}`,
			].join(" ")
		);
	}
	return lines.join("\n");
}

/** One line per zone and plan below a floor, e.g. `eu: spark monthly_cap in westeurope (worst -12.0% < 2.0%)`. */
export function formatAzureViolations(
	violations: readonly AzureViolation[]
): string[] {
	const groups = new Map<string, AzureViolation[]>();
	for (const violation of violations) {
		const key = `${violation.zone}: ${violation.planId} ${violation.metric}`;
		groups.set(key, [...(groups.get(key) ?? []), violation]);
	}
	return [...groups.entries()].map(([key, group]) => {
		const worst = group.reduce((a, b) => (b.margin < a.margin ? b : a));
		return `${key} in ${group.map((v) => v.region).join(", ")} (worst ${percent(worst.margin)} < ${percent(worst.minimum)})`;
	});
}
