import { z } from "zod";
import {
	AZURE_ON_STARTUP_CREDIT,
	AZURE_STATIC_IPV4_HOURLY_USD,
	AZURE_VM_HOURLY_USD,
	azureStandardSsdMonthlyUsd,
	azureStandardSsdTier,
} from "./azure-costs";
import { azureServerDiskGb } from "./azure-sizes";
import { HOURS_PER_MONTH } from "./economics";
import {
	type AzureLocationId,
	isAzureLocation,
	type LocationId,
	LocationIdSchema,
} from "./locations";
import { PLANS, type Plan, type PlanId, PlanIdSchema } from "./plans";
import { saleFeeCents } from "./sale-fees";

/**
 * Issue #99: the Value tier. Small and Medium are also sold as "Value",
 * on the cheapest Azure capacity in stock: Spot VMs of the AMD D v6
 * sizes, which Azure sells far below pay-as-you-go but can take back
 * (an eviction). The regular plan is the "Performance" tier: its D v6
 * size (issue #101) on regular capacity, never taken back.
 *
 * - Value is the default wherever its Spot capacity is in stock (the
 *   API's live stock check, `services/value-capacity.ts`); where it is
 *   not, the deploy page offers Performance with {@link TIER_COPY}.
 * - One price everywhere ({@link VALUE_OFFERS}), below the cheapest rival
 *   of the compared sizes (`apps/web/src/lib/host-compare.ts`), never below
 *   the fees of a sale plus the cash cost ({@link valueFloorCheck}).
 * - An evicted Value server moves to regular capacity of
 *   {@link ValueOffer.regularSize} and keeps the Value price.
 * - Sold with monthly subscriptions only: one Polar product per Value
 *   plan ({@link ValueOffer.polarSlug}), the same in every region.
 *
 * The capacity sources of each location, in order, are in
 * ./value-sources.ts: OVH VPS first in the EU, UK and US in the design,
 * off until the operator turns it on (`VALUE_OVH_ENABLED`; it bills
 * outside the Azure credit), and Azure Spot last everywhere.
 */

export const CapacityTierSchema = z.enum(["value", "performance"]);
export type CapacityTier = z.infer<typeof CapacityTierSchema>;

/** Where a Value server's compute comes from. */
export const ValueSourceSchema = z.enum([
	/** An Azure Spot VM (can be evicted). */
	"azure-spot",
	/** Regular Azure capacity, after an eviction or a full region. */
	"azure-regular",
]);
export type ValueSource = z.infer<typeof ValueSourceSchema>;

/** Customer-facing tier names and their one-line descriptions. */
export const TIER_COPY = {
	performance: {
		line: "Standard capacity that is never taken back, with every vCPU of the plan.",
		name: "Performance",
	},
	value: {
		line: "Spare cloud capacity at our lowest price. If the cloud needs it back, your server moves to standard capacity and keeps its price.",
		name: "Value",
	},
} as const satisfies Record<CapacityTier, { line: string; name: string }>;

/** A plan's Value offer. */
export interface ValueOffer {
	planId: PlanId;
	/** The Polar product slug (`POLAR_PRODUCTS`), one price in every region. */
	polarSlug: string;
	/** Monthly price, USD cents. */
	priceMonthlyCents: number;
	/** Regular-capacity size an evicted server moves to (same vCPU and memory). */
	regularSize: string;
	/** Spot sizes, cheapest first. */
	spotSizes: readonly string[];
	vcpu: number;
}

/**
 * The Value offers: Small and Medium, the sizes rivals are compared at.
 * Both run on 2 vCPU with the plan's memory and storage.
 */
export const VALUE_OFFERS: Readonly<Partial<Record<PlanId, ValueOffer>>> = {
	ember: {
		planId: "ember",
		polarSlug: "ember-value",
		priceMonthlyCents: 1999,
		regularSize: "Standard_B2as_v2",
		spotSizes: ["Standard_D2as_v6"],
		vcpu: 2,
	},
	spark: {
		planId: "spark",
		polarSlug: "spark-value",
		priceMonthlyCents: 999,
		regularSize: "Standard_B2als_v2",
		spotSizes: ["Standard_D2als_v6"],
		vcpu: 2,
	},
};

/** Every Value offer, cheapest first. */
export const VALUE_OFFER_LIST: readonly ValueOffer[] = Object.values(
	VALUE_OFFERS
)
	.filter((offer): offer is ValueOffer => offer !== undefined)
	.sort((a, b) => a.priceMonthlyCents - b.priceMonthlyCents);

/** A plan's Value offer; null when the plan has none. */
export function valueOfferFor(planId: string): ValueOffer | null {
	const id = PlanIdSchema.safeParse(planId);
	return id.success ? (VALUE_OFFERS[id.data] ?? null) : null;
}

/**
 * A plan's Value offer in a location: Azure regions only, and only while
 * the offer clears its floor there ({@link valueFloorCheck}). Stock is
 * separate (the API's live check).
 */
export function valueOfferIn(
	planId: string,
	location: LocationId
): ValueOffer | null {
	const offer = valueOfferFor(planId);
	if (!(offer && isAzureLocation(location))) {
		return null;
	}
	return valueFloorCheck(offer, location).ok ? offer : null;
}

/** The plan sold as Value: its name, price and vCPU (memory and storage stay). */
export function valuePlan(plan: Plan, offer: ValueOffer): Plan {
	return {
		...plan,
		name: valuePlanName(plan),
		polarSlug: offer.polarSlug,
		priceMonthlyCents: offer.priceMonthlyCents,
		vcpu: offer.vcpu,
	};
}

/** "Value Small", "Performance Medium". */
export function tierPlanName(
	plan: Pick<Plan, "name">,
	tier: CapacityTier
): string {
	return `${TIER_COPY[tier].name} ${plan.name}`;
}

/** "Value Small". */
export function valuePlanName(plan: Pick<Plan, "name">): string {
	return tierPlanName(plan, "value");
}

/**
 * Value is sold with monthly subscriptions only (one product per Value
 * plan). Null: the billing mode is unknown (the API did not answer).
 */
export function valueSoldWith(billingMode: string | null): boolean {
	return billingMode === "subscription";
}

// ---------------------------------------------------------------------------
// Costs and the floor
// ---------------------------------------------------------------------------

/**
 * Azure Spot prices per hour, USD, of the Value sizes (Linux, Retail
 * Prices API, the "… Spot" meters, read on {@link VALUE_PRICES_AS_OF}).
 * Spot prices move with demand; the stock check reads the live ones.
 */
export const AZURE_SPOT_HOURLY_USD: Readonly<
	Record<string, Readonly<Record<AzureLocationId, number>>>
> = {
	Standard_D2als_v6: {
		australiaeast: 0.018_665,
		centralindia: 0.009_61,
		eastasia: 0.020_513,
		eastus: 0.016_956,
		indonesiacentral: 0.016_798,
		japaneast: 0.019_404,
		malaysiawest: 0.016_798,
		northcentralus: 0.014_858,
		southeastasia: 0.018_665,
		swedencentral: 0.015_893,
		westeurope: 0.019_751,
		westus2: 0.014_858,
	},
	Standard_D2as_v6: {
		australiaeast: 0.021_067,
		centralindia: 0.010_829,
		eastasia: 0.023_285,
		eastus: 0.019_15,
		indonesiacentral: 0.019_034,
		japaneast: 0.021_806,
		malaysiawest: 0.019_034,
		northcentralus: 0.016_78,
		southeastasia: 0.021_067,
		swedencentral: 0.017_926,
		westeurope: 0.022_352,
		westus2: 0.016_78,
	},
};

/**
 * Pay-as-you-go prices per hour, USD, of the regular sizes evicted Value
 * servers move to that no Performance plan runs on (the others are in
 * `AZURE_VM_HOURLY_USD`).
 */
export const AZURE_VALUE_REGULAR_HOURLY_USD: Readonly<
	Record<string, Readonly<Record<AzureLocationId, number>>>
> = {
	Standard_B2as_v2: {
		australiaeast: 0.095,
		centralindia: 0.0492,
		eastasia: 0.105,
		eastus: 0.0752,
		indonesiacentral: 0.0855,
		japaneast: 0.098,
		malaysiawest: 0.0855,
		northcentralus: 0.0752,
		southeastasia: 0.0944,
		swedencentral: 0.0778,
		westeurope: 0.0864,
		westus2: 0.0752,
	},
};

/** ISO date the Value prices above were read. */
export const VALUE_PRICES_AS_OF = "2026-12-19";

/** A size's hourly list price in a region: Spot, else pay-as-you-go. */
function hourlyUsd(
	size: string,
	region: AzureLocationId,
	spot: boolean
): number | undefined {
	if (spot) {
		return AZURE_SPOT_HOURLY_USD[size]?.[region];
	}
	return (
		AZURE_VM_HOURLY_USD[size]?.[region] ??
		AZURE_VALUE_REGULAR_HOURLY_USD[size]?.[region]
	);
}

/**
 * List-price cost of a Value server for a month, USD cents: the VM (its
 * cheapest Spot size, or the regular size after an eviction), the plan's
 * Standard SSD and the static IPv4. Null when a price is missing.
 */
export function valueMonthlyCostCents(
	offer: ValueOffer,
	region: AzureLocationId,
	source: ValueSource = "azure-spot"
): number | null {
	const plan = PLANS[offer.planId];
	const size = source === "azure-spot" ? offer.spotSizes[0] : offer.regularSize;
	const vm = size ? hourlyUsd(size, region, source === "azure-spot") : null;
	const tier = azureStandardSsdTier(azureServerDiskGb(plan.volumeGb));
	if (vm === undefined || vm === null || tier === null) {
		return null;
	}
	const monthlyUsd =
		(vm + AZURE_STATIC_IPV4_HOURLY_USD) * HOURS_PER_MONTH +
		azureStandardSsdMonthlyUsd(tier, region);
	return Math.round(monthlyUsd * 100);
}

export interface ValueFloorCheck {
	/** Price minus fees is below the list cost (a warning while on credit). */
	belowList: boolean;
	/** The cash cost the floor holds against: 0 on the Azure credit, else the list cost. */
	cashCostCents: number;
	/** Worst-case fees of one sale (`saleFeeCents`). */
	feesCents: number;
	/** List cost on Spot ({@link valueMonthlyCostCents}); null when unknown. */
	listCostCents: number | null;
	/** Price minus fees covers the cash cost. */
	ok: boolean;
}

/**
 * The Value floor: the price never goes below the fees of a sale plus the
 * cash cost. While the Azure bill is paid from the startup credit
 * (`AZURE_ON_STARTUP_CREDIT`) the cash cost of Azure capacity is nothing
 * and a list-price shortfall is only a warning (`belowList`), as in the
 * Azure price check; once the credit ends the list cost is the cash cost
 * and an offer below it stops selling.
 */
export function valueFloorCheck(
	offer: ValueOffer,
	region: AzureLocationId,
	onCredit: boolean = AZURE_ON_STARTUP_CREDIT
): ValueFloorCheck {
	const feesCents = saleFeeCents(offer.priceMonthlyCents);
	const listCostCents = valueMonthlyCostCents(offer, region);
	const net = offer.priceMonthlyCents - feesCents;
	const cashCostCents = onCredit
		? 0
		: (listCostCents ?? Number.POSITIVE_INFINITY);
	return {
		belowList: listCostCents === null || net < listCostCents,
		cashCostCents,
		feesCents,
		listCostCents,
		ok: net >= cashCostCents,
	};
}

// ---------------------------------------------------------------------------
// API: GET /api/catalog/value (offers and live stock)
// ---------------------------------------------------------------------------

export const ValueOfferDtoSchema = z.object({
	memoryMb: z.number().int(),
	name: z.string(),
	planId: PlanIdSchema,
	priceMonthlyCents: z.number().int(),
	vcpu: z.number(),
	volumeGb: z.number().int(),
});
export type ValueOfferDto = z.infer<typeof ValueOfferDtoSchema>;

export const ValueStockEntrySchema = z.object({
	/** Spot capacity of the offer's size is in stock there right now. */
	inStock: z.boolean(),
	location: LocationIdSchema,
	/**
	 * OVH VPS, read-only (only while `VALUE_OVH_ENABLED` is on): the OVH
	 * datacenter a new Value server would use there, or why none
	 * (`ValueSourceSkip`). Value servers are made on Azure until OVH
	 * orders are switched on.
	 */
	ovhVps: z
		.object({
			datacenter: z.string().nullable(),
			reason: z.string().nullable(),
		})
		.optional(),
	planId: PlanIdSchema,
});
export type ValueStockEntry = z.infer<typeof ValueStockEntrySchema>;

export const ValueStockResponseSchema = z.object({
	/** When the stock was last read (ISO). */
	checkedAt: z.string(),
	/** The Value offers on sale (empty when this API does not sell Value). */
	offers: z.array(ValueOfferDtoSchema),
	/** One entry per offer and open Azure region. */
	stock: z.array(ValueStockEntrySchema),
});
export type ValueStockResponse = z.infer<typeof ValueStockResponseSchema>;

/** The public shape of a Value offer. */
export function valueOfferDto(offer: ValueOffer): ValueOfferDto {
	const plan = PLANS[offer.planId];
	return {
		memoryMb: plan.memoryMb,
		name: valuePlanName(plan),
		planId: offer.planId,
		priceMonthlyCents: offer.priceMonthlyCents,
		vcpu: offer.vcpu,
		volumeGb: plan.volumeGb,
	};
}

/** Whether a stock answer has Value in stock for a plan in a location. */
export function isValueInStock(
	stock: Pick<ValueStockResponse, "stock"> | null | undefined,
	planId: string,
	location: string
): boolean {
	return (
		stock?.stock.some(
			(entry) =>
				entry.planId === planId && entry.location === location && entry.inStock
		) ?? false
	);
}
