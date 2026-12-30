import { z } from "zod";

import { AZURE_PLAN_SIZES } from "./azure-sizes";
import type { GameDefinition } from "./games";
import { HETZNER_OFFERS } from "./hetzner-offers";
import {
	AZURE_LOCATION_IDS,
	HETZNER_LOCATION_IDS,
	type LocationId,
	LocationIdSchema,
	priceZoneOf,
} from "./locations";
import { isLocationOpen, isPriceZoneOpen } from "./open-locations";
import { type PlanId, PlanIdSchema, type V5PlanId } from "./plan-ids";
import { V9_PLANS } from "./plans-v9";
import { PLANS_V9_ON_SALE } from "./plans-v9-switch";

/**
 * Hosting plans. Each plan maps 1:1 onto a Hetzner Cloud server type per
 * location (`planServerTypeIn`; the US runs the first CPX generation) so
 * every customer server is its own isolated VM. `polarSlug` is the slug used with
 * the Better Auth Polar `checkout` plugin; the Polar product id for each slug
 * is supplied at runtime via the `POLAR_PRODUCTS` env var on the API server
 * (JSON: `{ "<slug>": "<polar product id>" }`).
 */

/**
 * Plan ids live in `./plan-ids`, locations, network zones and price zones in
 * `./locations`, and the rule for which of them are open in
 * `./open-locations`; they are re-exported here because most callers
 * import them with the plans.
 */
// biome-ignore lint/performance/noBarrelFile: `@alchemy/shared/plans` stays the one import for plan facts; the moved location, open-location, plan change, limits and usage sections keep their old import path.
export {
	ALL_LOCATIONS,
	AZURE_LOCATION_IDS,
	type AzureLocationId,
	BASE_PRICE_ZONE,
	EU_LOCATIONS,
	HETZNER_LOCATION_IDS,
	type HetznerLocationId,
	hetznerAreaOf,
	isAzureLocation,
	isHetznerLocation,
	LAUNCH_LOCATIONS,
	LAUNCH_WAKER_NETWORK_ZONES,
	LOCATION_LIST,
	LOCATIONS,
	type LocationCloud,
	type LocationId,
	LocationIdSchema,
	type LocationInfo,
	type NetworkZone,
	NetworkZoneSchema,
	networkZoneOf,
	PRICE_ZONE_LIST,
	PRICE_ZONES,
	type PriceZone,
	type PriceZoneId,
	PriceZoneIdSchema,
	planZoneSlug,
	priceZoneOf,
	wakesOnConnect,
	zoneLocationIds,
} from "./locations";
export {
	isLocationOpen,
	isPriceZoneOpen,
	openLocationList,
	openLocationsOf,
} from "./open-locations";
export {
	isFlatPricePlan,
	isLegacyPlanId,
	isV5PlanId,
	isV9PlanId,
	LEGACY_PLAN_IDS,
	type LegacyPlanId,
	LegacyPlanIdSchema,
	legacyPlanId,
	type PlanId,
	PlanIdSchema,
	V5_PLAN_IDS,
	type V5PlanId,
	V9_PLAN_IDS,
	type V9PlanId,
	v5PlanId,
} from "./plan-ids";

export const PlanSchema = z.object({
	/** Days a remote (offsite) backup is kept before the nightly sweep deletes it (v4 F2). */
	backupRetentionDays: z.number().int().min(0),
	/** Max remote (offsite) backups per server (v4 F2); 0 = offsite unavailable. */
	backupSlots: z.number().int().min(0),
	dedicatedCpu: z.boolean(),
	/** Local NVMe disk of the server type (OS + docker images). */
	diskGb: z.number().int(),
	/**
	 * The Hetzner server type in Europe. Other locations may differ (the US
	 * sells only the first CPX generation): create, stock-check and cost
	 * with `planServerTypeIn(plan, location)`; `planInLocation` returns the
	 * plan with that location's type, specs and prices.
	 */
	hetznerServerType: z.string(),
	highlight: z.boolean().default(false),
	id: PlanIdSchema,
	/**
	 * Outgoing traffic Hetzner includes per month, in TB (Europe 20 TB;
	 * Singapore and the US much less, see `planInLocation`). Absent from
	 * older APIs.
	 */
	includedTrafficTb: z.number().optional(),
	/** Locations where the plan's server type for that location can be created. */
	locations: z.array(LocationIdSchema),
	memoryMb: z.number().int(),
	/** Days of per-minute metrics history kept (v4 F11). */
	metricsRetentionDays: z.number().int().min(1),
	name: z.string(),
	polarSlug: z.string(),
	/**
	 * Price per hibernated hour, in USD cents. Covers the Volume only; the
	 * Floating IP is the separately billed {@link STATIC_IP_ADDON} (v5 B2).
	 */
	priceHibernatedHourlyCents: z.number(),
	/**
	 * Price per running hour (usage/serverless billing), in USD cents:
	 * server, its primary IPv4 and the Volume (v5: Hetzner bills started
	 * hours, see {@link MIN_BILLED_RUNNING_MINUTES_PER_VM}).
	 */
	priceHourlyCents: z.number(),
	/** Monthly price shown to customers, in USD cents. */
	priceMonthlyCents: z.number().int(),
	recommendedFor: z.array(z.string()),
	/**
	 * v5 B1: offered for new checkouts, creates and plan changes. False for
	 * plans kept only for existing servers (Inferno, Titan); absent from
	 * older APIs (= sellable).
	 */
	sellable: z.boolean().default(true),
	/**
	 * v5 B1: the plan existing customers of a non-sellable plan are offered
	 * a free move to. Absent on sellable plans.
	 */
	successorPlanId: PlanIdSchema.optional(),
	vcpu: z.number(),
	/**
	 * Storage for game data, GB: the Volume, or on Azure the part of the OS
	 * disk above the system (`azureServerDiskGb`). The location's size is
	 * {@link planVolumeGbIn} (`planInLocation` sets it).
	 */
	volumeGb: z.number().int(),
});
export type Plan = z.infer<typeof PlanSchema>;

/** The three customer prices of a plan, in USD cents. */
export type PlanPrices = Pick<
	Plan,
	"priceHibernatedHourlyCents" | "priceHourlyCents" | "priceMonthlyCents"
>;

/** Memory reserved for the OS, Docker and the agent. */
export const SYSTEM_RESERVED_MEMORY_MB = 768;

/**
 * A plan's Europe server facts from {@link HETZNER_OFFERS} (the single
 * source of server types, specs and traffic): the base plan is the plan
 * as sold in Europe. Every plan runs in every Hetzner location, on the
 * server type Hetzner sells there, and in every Azure region when it has
 * an Azure size (`AZURE_PLAN_SIZES`; none has 32 GB under the
 * subscription's size policy).
 */
function europeServer(
	id: V5PlanId
): Pick<
	Plan,
	"diskGb" | "hetznerServerType" | "includedTrafficTb" | "locations" | "vcpu"
> {
	const offer = HETZNER_OFFERS[id].eu;
	return {
		diskGb: offer.diskGb,
		hetznerServerType: offer.serverType,
		includedTrafficTb: offer.includedTrafficTb,
		locations: [
			...HETZNER_LOCATION_IDS,
			...(AZURE_PLAN_SIZES[id] ? AZURE_LOCATION_IDS : []),
		],
		vcpu: offer.vcpu,
	};
}

/**
 * The plans before v9: four sellable shared-vCPU plans plus the dedicated-vCPU plans
 * kept for existing customers only.
 *
 * 2026-11-28 (pricing v2): the sellable plans moved from cost-optimized
 * CX (cx23 … cx53, almost never in stock) to Regular Performance CPX
 * (cpx22 / cpx32 / cpx42 / cpx62), which costs about 3.5 to 4.4 times as
 * much, so every price rose with it. The prices here are the Europe base
 * prices; other locations multiply them by Hetzner's own price ratio for
 * the plan there (`locationPriceRatio` in `hetzner-offers.ts`, applied by
 * `planInLocation` in `location-prices.ts`). The running and asleep hourly
 * rates are still the v2 rates, costed on Nuremberg and Falkenstein.
 *
 * 2026-12-10 (pricing v3, phase 1): `priceMonthlyCents`, the flat monthly
 * price (the cap of an always-on server), was lowered to a thin margin
 * costed on Helsinki at Hetzner's prices of 2026-12-02: $23.99, $42.99,
 * $84.99 and $159.99 (were $29.99, $57.99, $107.99, $199.99). New servers
 * are placed in Helsinki only in Europe (`LAUNCH_LOCATIONS`), and the unit
 * economics gate (`MIN_MONTHLY_CAP_MARGIN` in `economics.ts`) holds every
 * cap at 2% or more there after every fee of a sale in the worst case
 * (`WORST_CASE_SALE_FEES`). Re-check with `bun scripts/check-unit-economics.ts`
 * before creating Polar prices.
 *
 * Volumes shrank for new servers in v5 B1 (Small 20 → 15, Medium 40 → 30,
 * Large 100 → 80); an existing Volume never shrinks because the
 * provisioner floors the size with {@link volumeFloorGb}.
 *
 * Issue #100 (19 Dec 2026): storage rose to Small 50, Medium 80, Large
 * 120 and Large Dedicated 160 GB (Extra Large 160 and Extra Large
 * Dedicated 200 are unchanged). In a Hetzner location Small, Medium and
 * Large keep 15, 30 and 80 GB ({@link planVolumeGbIn}).
 */
const PLANS_BEFORE_V9: Record<V5PlanId, Plan> = {
	blaze: {
		...europeServer("blaze"),
		backupRetentionDays: 30,
		backupSlots: 10,
		dedicatedCpu: false,
		highlight: false,
		id: "blaze",
		memoryMb: 16_384,
		metricsRetentionDays: 30,
		name: "Large",
		polarSlug: "blaze",
		priceHibernatedHourlyCents: 1,
		priceHourlyCents: 19.5,
		priceMonthlyCents: 8499,
		recommendedFor: ["minecraft-java", "cs2"],
		sellable: true,
		volumeGb: 120,
	},
	colossus: {
		...europeServer("colossus"),
		backupRetentionDays: 30,
		backupSlots: 20,
		dedicatedCpu: false,
		highlight: false,
		id: "colossus",
		memoryMb: 32_768,
		metricsRetentionDays: 30,
		name: "Extra Large",
		polarSlug: "colossus",
		priceHibernatedHourlyCents: 2,
		priceHourlyCents: 36.9,
		priceMonthlyCents: 15_999,
		recommendedFor: ["minecraft-java", "cs2"],
		sellable: true,
		volumeGb: 160,
	},
	ember: {
		...europeServer("ember"),
		backupRetentionDays: 14,
		backupSlots: 5,
		dedicatedCpu: false,
		highlight: true,
		id: "ember",
		memoryMb: 8192,
		metricsRetentionDays: 30,
		name: "Medium",
		polarSlug: "ember",
		priceHibernatedHourlyCents: 0.4,
		priceHourlyCents: 9.9,
		priceMonthlyCents: 4299,
		recommendedFor: ["minecraft-java", "tf2"],
		sellable: true,
		volumeGb: 80,
	},
	inferno: {
		...europeServer("inferno"),
		backupRetentionDays: 30,
		backupSlots: 10,
		dedicatedCpu: true,
		highlight: false,
		id: "inferno",
		memoryMb: 16_384,
		metricsRetentionDays: 30,
		name: "Large Dedicated",
		polarSlug: "inferno",
		priceHibernatedHourlyCents: 1.1,
		priceHourlyCents: 25,
		priceMonthlyCents: 14_999,
		recommendedFor: ["minecraft-java"],
		sellable: false,
		successorPlanId: "blaze",
		volumeGb: 160,
	},
	spark: {
		...europeServer("spark"),
		backupRetentionDays: 7,
		backupSlots: 3,
		dedicatedCpu: false,
		highlight: false,
		id: "spark",
		memoryMb: 4096,
		metricsRetentionDays: 14,
		name: "Small",
		polarSlug: "spark",
		priceHibernatedHourlyCents: 0.2,
		priceHourlyCents: 5.5,
		priceMonthlyCents: 2399,
		recommendedFor: ["minecraft-java", "minecraft-bedrock", "tf2"],
		sellable: true,
		volumeGb: 50,
	},
	titan: {
		...europeServer("titan"),
		backupRetentionDays: 30,
		backupSlots: 20,
		dedicatedCpu: true,
		highlight: false,
		id: "titan",
		memoryMb: 32_768,
		metricsRetentionDays: 30,
		name: "Extra Large Dedicated",
		polarSlug: "titan",
		priceHibernatedHourlyCents: 2.6,
		priceHourlyCents: 41,
		priceMonthlyCents: 24_999,
		recommendedFor: ["minecraft-java", "cs2"],
		sellable: false,
		successorPlanId: "colossus",
		volumeGb: 200,
	},
};

/**
 * The plan table with the v9 plans (`./plans-v9`) on sale or not. Off: only
 * the plans before, exactly as they were (the v9 ids are unknown, although
 * the type has them). On: the v9 plans are sold; the plans before keep
 * their prices for the servers on them, and none is offered a free move.
 */
export function plansWith(v9OnSale: boolean): Record<PlanId, Plan> {
	if (!v9OnSale) {
		return PLANS_BEFORE_V9 as Record<PlanId, Plan>;
	}
	const kept = Object.values(PLANS_BEFORE_V9).map((plan): [string, Plan] => [
		plan.id,
		{ ...plan, highlight: false, sellable: false, successorPlanId: undefined },
	]);
	return {
		...(Object.fromEntries(kept) as Record<V5PlanId, Plan>),
		...V9_PLANS,
	};
}

export const PLANS: Record<PlanId, Plan> = plansWith(PLANS_V9_ON_SALE);

/**
 * Whether existing servers are told their plan is retired and offered its
 * successor. A plan that is only closed to new servers is not.
 */
export function isRetiredPlan(
	plan: Pick<Plan, "sellable" | "successorPlanId">
): boolean {
	return !plan.sellable && plan.successorPlanId !== undefined;
}

/**
 * Whether servers on a plan can add extra memory and servers: every plan
 * sold, and the shared-vCPU plans closed when the v9 plans went on sale
 * (their servers keep add-ons). Not the dedicated plans closed in v5.
 */
export function planTakesAddons(
	plan: Pick<Plan, "dedicatedCpu" | "sellable" | "successorPlanId">
): boolean {
	return plan.sellable || !(plan.dedicatedCpu || isRetiredPlan(plan));
}

/**
 * Every plan, cheapest first (v3 U1; ties keep the cheaper hourly price
 * first). A copy is sorted instead of `toSorted` so older JS engines
 * (Hermes in the native app) work too.
 */
export const PLAN_LIST: Plan[] = [...Object.values(PLANS)].sort(
	comparePlanPrices
);

/** Cheapest first: monthly price, then hourly price (the PLAN_LIST order). */
export function comparePlanPrices(a: Plan, b: Plan): number {
	return (
		a.priceMonthlyCents - b.priceMonthlyCents ||
		a.priceHourlyCents - b.priceHourlyCents
	);
}

/**
 * v5 B1: plans offered to new customers, cheapest first. Pricing page,
 * deploy wizard, native app, extension, checkout and plan-change targets
 * use this list; {@link PLAN_LIST} stays complete for showing existing
 * servers.
 */
export const SELLABLE_PLAN_LIST: Plan[] = PLAN_LIST.filter(
	(plan) => plan.sellable
);

export function getPlan(id: string): Plan | undefined {
	return PlanIdSchema.safeParse(id).success ? PLANS[id as PlanId] : undefined;
}

/** Whether a plan id is offered to new customers (unknown ids: false). */
export function isPlanSellable(id: string): boolean {
	return getPlan(id)?.sellable === true;
}

/**
 * Whether a new server (checkout, create, plan-change target) may use this
 * plan in this location: the plan is sellable, its server type exists
 * there and the location is open at launch. Live Hetzner stock is checked
 * separately (`@alchemy/shared/availability`).
 */
export function planSellableIn(plan: Plan, location: LocationId): boolean {
	return (
		plan.sellable && planAvailableIn(plan, location) && isLocationOpen(location)
	);
}

/** Memory handed to the game process for a plan. */
export function gameMemoryMb(plan: Plan): number {
	return plan.memoryMb - SYSTEM_RESERVED_MEMORY_MB;
}

/** Storage a game needs: its files plus a quarter for worlds and updates. */
export function gameVolumeGb(game: GameDefinition): number {
	return Math.ceil(game.installSizeGb * 1.25);
}

export function planSupportsGame(plan: Plan, game: GameDefinition): boolean {
	return (
		gameMemoryMb(plan) >= game.minMemoryMb &&
		plan.volumeGb >= gameVolumeGb(game)
	);
}

/** Whether a plan's server type can be created in a location. */
export function planAvailableIn(plan: Plan, location: LocationId): boolean {
	return plan.locations.includes(location);
}

/**
 * Whether a server may MOVE to this plan in this location (plan change,
 * free move off a retired plan, upgrade hint): the plan's server type for
 * that location exists there and billing can charge the location's price
 * zone ({@link isPriceZoneOpen}: Europe always, another zone once opened).
 * A server in a closed Europe location (Nuremberg, Falkenstein) still
 * passes here; the API refuses its plan change as `region_closed`
 * (pricing v3: the caps are costed on Helsinki).
 */
export function planBillableIn(plan: Plan, location: LocationId): boolean {
	return (
		planAvailableIn(plan, location) && isPriceZoneOpen(priceZoneOf(location).id)
	);
}

export function formatCents(cents: number): string {
	return `$${(cents / 100).toFixed(2)}`;
}

/** Volume sizes per location and the deploy floor (`./plan-volume`), re-exported for existing imports. */
export {
	PRE_V5_VOLUME_GB,
	planVolumeGbIn,
	planWithVolumeIn,
	volumeFloorGb,
} from "./plan-volume";
/**
 * Per-server limits (`./trial`) and usage billing (`./usage-billing`) are
 * re-exported here for existing imports.
 */
export { type ServerLimits, serverLimits } from "./trial";
export {
	billedRunningMinutes,
	HIBERNATE_BEFORE_HOUR_END_MINUTES,
	idleHibernateAtMinutes,
	MIN_BILLED_RUNNING_MINUTES_PER_VM,
	pricePerMinuteCents,
	STATIC_IP_ADDON,
	subscriptionMonthlyCents,
	USAGE_MINIMUM_EVENT_NAME,
	USAGE_MINIMUM_MONTHLY_CENTS,
	type UsageMeterState,
	UsageMeterStateSchema,
	usageRateCents,
} from "./usage-billing";
