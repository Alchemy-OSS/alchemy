import { z } from "zod";

import type { GameDefinition } from "./games";
import { HETZNER_OFFERS } from "./hetzner-offers";
import { ALL_LOCATIONS, type LocationId, LocationIdSchema } from "./locations";
import { isLocationOpen } from "./open-locations";

/**
 * Hosting plans. Each plan maps 1:1 onto a Hetzner Cloud server type per
 * location (`planServerTypeIn`; the US runs the first CPX generation) so
 * every customer server is its own isolated VM. `polarSlug` is the slug used with
 * the Better Auth Polar `checkout` plugin; the Polar product id for each slug
 * is supplied at runtime via the `POLAR_PRODUCTS` env var on the API server
 * (JSON: `{ "<slug>": "<polar product id>" }`).
 */

/**
 * Plan ids understood by every client released before v5. Old native and
 * extension builds bundle this list and parse WS frames strictly, so a
 * plan id outside it must never reach them (see {@link legacyPlanId} and
 * `dtoForClient` in `@alchemy/shared/api`).
 */
export const LEGACY_PLAN_IDS = [
	"spark",
	"ember",
	"blaze",
	"inferno",
	"titan",
] as const;
export const LegacyPlanIdSchema = z.enum(LEGACY_PLAN_IDS);
export type LegacyPlanId = z.infer<typeof LegacyPlanIdSchema>;

/** v5 B1: `colossus` (cpx62 since 2026-11-28) is appended; never reorder or remove ids. */
export const PlanIdSchema = z.enum([...LEGACY_PLAN_IDS, "colossus"]);
export type PlanId = z.infer<typeof PlanIdSchema>;

/**
 * The closest pre-v5 plan id for a plan, for clients without the
 * `plans-v5` capability (`colossus` → `titan`: both 32 GB). Legacy ids map
 * to themselves.
 */
export function legacyPlanId(id: PlanId): LegacyPlanId {
	return id === "colossus" ? "titan" : id;
}

/** Whether a plan id is one pre-v5 clients understand. */
export function isLegacyPlanId(id: string): id is LegacyPlanId {
	return LegacyPlanIdSchema.safeParse(id).success;
}

/**
 * Locations, network zones and price zones live in `./locations`, and the
 * rule for which of them are open in `./open-locations`; they are
 * re-exported here because most callers import them with the plans.
 */
<<<<<<< origin/port/regions-1210
// biome-ignore lint/performance/noBarrelFile: `@alchemy/shared/plans` stays the one import for plan facts; the moved location, open-location, plan change, limits and usage sections keep their old import path.
export {
	ALL_LOCATIONS,
	BASE_PRICE_ZONE,
	EU_LOCATIONS,
	LAUNCH_WAKER_NETWORK_ZONES,
	LOCATION_LIST,
	LOCATIONS,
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
	priceZoneOf,
	planZoneSlug,
	zoneLocationIds,
} from "./locations";
export {
	isLocationOpen,
	openLocationList,
	openLocationsOf,
} from "./open-locations";
||||||| a627ddc0
export const EU_LOCATIONS = [
	"fsn1",
	"nbg1",
	"hel1",
] as const satisfies readonly LocationId[];

/**
 * Locations that sell the current Regular Performance CPX generation
 * (cpx22 … cpx62), which every sellable plan runs on since 2026-11-28
 * (CX is almost never in stock). The US locations (ash, hil) only sell
 * the first CPX generation (cpx21 …), with different sizes and prices.
 */
export const CPX_LOCATIONS = [
	...EU_LOCATIONS,
	"sin",
] as const satisfies readonly LocationId[];

/** Every location (for server types sold everywhere, e.g. CCX). */
export const ALL_LOCATIONS = LocationIdSchema.options;

/**
 * The one source of truth for which regions exist for customers: Europe
 * only (CEO, 7 Dec 2026). Plans still list every location their server
 * type exists in (existing servers keep working there), but a location
 * outside this list is never shown, priced, offered on a waitlist or
 * sold: the public catalog, the web app and the docs leave it out.
 */
export const LAUNCH_LOCATIONS = [
	...EU_LOCATIONS,
] as const satisfies readonly LocationId[];

/** Whether new servers can be created in a location (and it is shown at all). */
export function isLocationOpen(location: LocationId): boolean {
	return (LAUNCH_LOCATIONS as readonly LocationId[]).includes(location);
}

/** The open locations of a list, in its order (plan locations, catalog). */
export function openLocationsOf(
	locations: readonly LocationId[]
): LocationId[] {
	return locations.filter(isLocationOpen);
}

/** Hetzner network zones; a Floating IP can only move within its zone. */
export const NetworkZoneSchema = z.enum([
	"eu-central",
	"us-east",
	"us-west",
	"ap-southeast",
]);
export type NetworkZone = z.infer<typeof NetworkZoneSchema>;

/**
 * v5 H5: zones that run a waker at launch. One EU waker serves every
 * eu-central location; US and Singapore wakers are deployed only once the
 * zone has a paid static-IP server.
 */
export const LAUNCH_WAKER_NETWORK_ZONES = [
	"eu-central",
] as const satisfies readonly NetworkZone[];
=======
export const EU_LOCATIONS = [
	"fsn1",
	"nbg1",
	"hel1",
] as const satisfies readonly LocationId[];

/**
 * Locations that sell the current Regular Performance CPX generation
 * (cpx22 … cpx62), which every sellable plan runs on since 2026-11-28
 * (CX is almost never in stock). The US locations (ash, hil) only sell
 * the first CPX generation (cpx21 …), with different sizes and prices.
 */
export const CPX_LOCATIONS = [
	...EU_LOCATIONS,
	"sin",
] as const satisfies readonly LocationId[];

/** Every location (for server types sold everywhere, e.g. CCX). */
export const ALL_LOCATIONS = LocationIdSchema.options;

/**
 * The one source of truth for which regions exist for customers: Europe
 * only (CEO, 7 Dec 2026), and in Europe Helsinki only (pricing v3,
 * 10 Dec 2026): the monthly caps are costed on Helsinki, the cheapest EU
 * location, and would lose money in Nuremberg or Falkenstein. When
 * Helsinki has no stock of a plan's server type, that plan is sold out in
 * Europe (waitlist); it is never placed in another EU location instead.
 * Plans still list every location their server type exists in (existing
 * servers keep working there), but a location outside this list is never
 * shown, priced, offered on a waitlist or sold: the public catalog, the
 * web app and the docs leave it out.
 */
export const LAUNCH_LOCATIONS = [
	"hel1",
] as const satisfies readonly LocationId[];

/** Whether new servers can be created in a location (and it is shown at all). */
export function isLocationOpen(location: LocationId): boolean {
	return (LAUNCH_LOCATIONS as readonly LocationId[]).includes(location);
}

/** The open locations of a list, in its order (plan locations, catalog). */
export function openLocationsOf(
	locations: readonly LocationId[]
): LocationId[] {
	return locations.filter(isLocationOpen);
}

/** Hetzner network zones; a Floating IP can only move within its zone. */
export const NetworkZoneSchema = z.enum([
	"eu-central",
	"us-east",
	"us-west",
	"ap-southeast",
]);
export type NetworkZone = z.infer<typeof NetworkZoneSchema>;

/**
 * v5 H5: zones that run a waker at launch. One EU waker serves every
 * eu-central location; US and Singapore wakers are deployed only once the
 * zone has a paid static-IP server.
 */
export const LAUNCH_WAKER_NETWORK_ZONES = [
	"eu-central",
] as const satisfies readonly NetworkZone[];
>>>>>>> origin/merge/alchemy-1210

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
	/** Size of the persistent Hetzner Volume holding game data. */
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
 * as sold in Europe. Every plan runs in every location, on the server
 * type Hetzner sells there.
 */
function europeServer(
	id: PlanId
): Pick<
	Plan,
	"diskGb" | "hetznerServerType" | "includedTrafficTb" | "locations" | "vcpu"
> {
	const offer = HETZNER_OFFERS[id].eu;
	return {
		diskGb: offer.diskGb,
		hetznerServerType: offer.serverType,
		includedTrafficTb: offer.includedTrafficTb,
		locations: [...ALL_LOCATIONS],
		vcpu: offer.vcpu,
	};
}

/**
 * Lineup: four sellable shared-vCPU plans plus the dedicated-vCPU plans
 * kept for existing customers only.
 *
 * 2026-11-28 (pricing v2): the sellable plans moved from cost-optimized
 * CX (cx23 … cx53, almost never in stock) to Regular Performance CPX
 * (cpx22 / cpx32 / cpx42 / cpx62), which costs about 3.5 to 4.4 times as
 * much, so every price rose with it. The prices here are the Europe base
<<<<<<< origin/port/regions-1210
 * prices, costed on the most expensive EU location (Nuremberg and
 * Falkenstein) at Hetzner's prices of 2026-11-28, which include its 2026
 * price rises. Other locations multiply them by Hetzner's own price ratio
 * for the plan there (`locationPriceRatio` in `hetzner-offers.ts`, applied
 * by `planInLocation` in `location-prices.ts`). `priceMonthlyCents` is the
 * flat monthly price.
 * Re-check with `bun scripts/check-unit-economics.ts` before creating
 * Polar prices.
||||||| a627ddc0
 * prices, costed on the most expensive EU location (Nuremberg and
 * Falkenstein) at Hetzner's prices of 2026-11-28, which include its 2026
 * price rises; other locations multiply them (see {@link PRICE_ZONES} and
 * {@link planInLocation}). `priceMonthlyCents` is the flat monthly price.
 * Re-check with `bun scripts/check-unit-economics.ts` before creating
 * Polar prices.
=======
 * prices; other locations multiply them (see {@link PRICE_ZONES} and
 * {@link planInLocation}). The running and asleep hourly rates are still
 * the v2 rates, costed on Nuremberg and Falkenstein.
 *
 * 2026-12-10 (pricing v3, phase 1): `priceMonthlyCents`, the flat monthly
 * price (the cap of an always-on server), was lowered to a thin margin
 * costed on Helsinki at Hetzner's prices of 2026-12-02: $23.99, $42.99,
 * $84.99 and $159.99 (were $29.99, $57.99, $107.99, $199.99). New servers
 * are placed in Helsinki only ({@link LAUNCH_LOCATIONS}), and the unit
 * economics gate (`MIN_MONTHLY_CAP_MARGIN` in `economics.ts`) holds every
 * cap at 2% or more there after every fee of a sale in the worst case
 * (`WORST_CASE_SALE_FEES`). Re-check with `bun scripts/check-unit-economics.ts`
 * before creating Polar prices.
>>>>>>> origin/merge/alchemy-1210
 *
 * Volumes shrank for new servers in v5 B1 (Small 20 → 15, Medium 40 → 30,
 * Large 100 → 80); an existing Volume never shrinks because the
 * provisioner floors the size with {@link volumeFloorGb}.
 */
export const PLANS: Record<PlanId, Plan> = {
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
		volumeGb: 80,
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
		volumeGb: 30,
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
		volumeGb: 100,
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
		volumeGb: 15,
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

/**
 * Volume sizes before v5 B1 shrank them for new servers. A server whose
 * stored Volume size is unknown but whose Volume already exists must be
 * floored at its old size, or a deploy would shrink (replace) it.
 */
export const PRE_V5_VOLUME_GB: Record<LegacyPlanId, number> = {
	blaze: 100,
	ember: 40,
	inferno: 100,
	spark: 20,
	titan: 200,
};

/**
 * The Volume size floor (`GS_VOLUME_GB` / `volumeGbFloor`) for a deploy.
 * `storedVolumeGb` is the size the last deploy reported (null when never
 * reported); `volumeExists` is true once a Volume was ever created for
 * the server. Unknown size + existing Volume → the larger of the plan's
 * size and its pre-v5 size, so no existing Volume shrinks.
 */
export function volumeFloorGb(input: {
	planId: PlanId;
	storedVolumeGb: number | null | undefined;
	volumeExists: boolean;
}): number {
	const plan = PLANS[input.planId];
	if (typeof input.storedVolumeGb === "number" && input.storedVolumeGb > 0) {
		return Math.max(plan.volumeGb, input.storedVolumeGb);
	}
	if (!input.volumeExists) {
		return plan.volumeGb;
	}
	const legacy = isLegacyPlanId(input.planId)
		? PRE_V5_VOLUME_GB[input.planId]
		: 0;
	return Math.max(plan.volumeGb, legacy);
}

/** Memory handed to the game process for a plan. */
export function gameMemoryMb(plan: Plan): number {
	return plan.memoryMb - SYSTEM_RESERVED_MEMORY_MB;
}

export function planSupportsGame(plan: Plan, game: GameDefinition): boolean {
	return (
		gameMemoryMb(plan) >= game.minMemoryMb &&
		plan.volumeGb >= Math.ceil(game.installSizeGb * 1.25)
	);
}

/** Whether a plan's server type can be created in a location. */
export function planAvailableIn(plan: Plan, location: LocationId): boolean {
	return plan.locations.includes(location);
}

<<<<<<< origin/port/regions-1210
||||||| a627ddc0
// ---------------------------------------------------------------------------
// Price zones (pricing v2, 2026-11-28)
// ---------------------------------------------------------------------------

export const PriceZoneIdSchema = z.enum(["eu", "sin", "us"]);
export type PriceZoneId = z.infer<typeof PriceZoneIdSchema>;

export interface PriceZone {
	id: PriceZoneId;
	/** Locations billed at this zone's prices. */
	locations: readonly LocationId[];
	/** Factor on the Europe base prices in {@link PLANS}. */
	multiplier: number;
	name: string;
}

/**
 * Hetzner charges different prices per location, so plan prices follow:
 * the prices in {@link PLANS} are the Europe base (costed on Nuremberg and
 * Falkenstein, the most expensive EU location; Helsinki is about 15%
 * cheaper for us), and every other zone multiplies them. Hetzner's CPX
 * prices on 2026-11-28: Singapore is 1.32 to 1.38 times Nuremberg; the US
 * sells only the first CPX generation at 1.64 to 1.83 times.
 *
 * Billing charges the base prices only (one Polar meter price per plan
 * and state), so a zone with a multiplier other than 1 must stay out of
 * {@link LAUNCH_LOCATIONS} until billing charges its prices; `plans.test`
 * enforces this.
 */
export const PRICE_ZONES: Record<PriceZoneId, PriceZone> = {
	eu: {
		id: "eu",
		locations: EU_LOCATIONS,
		multiplier: 1,
		name: "Europe",
	},
	sin: {
		id: "sin",
		locations: ["sin"],
		multiplier: 1.35,
		name: "Singapore",
	},
	us: {
		id: "us",
		locations: ["ash", "hil"],
		multiplier: 1.8,
		name: "United States",
	},
};

export const PRICE_ZONE_LIST: PriceZone[] = Object.values(PRICE_ZONES);

/** The price zone of a location (every location is in exactly one). */
export function priceZoneOf(location: LocationId): PriceZone {
	const zone = PRICE_ZONE_LIST.find((candidate) =>
		candidate.locations.includes(location)
	);
	if (!zone) {
		throw new Error(`Location "${location}" has no price zone`);
	}
	return zone;
}

/** Factor on the Europe base prices for a location (1 in the EU). */
export function locationPriceMultiplier(location: LocationId): number {
	return priceZoneOf(location).multiplier;
}

/** The three customer prices of a plan, in USD cents. */
export type PlanPrices = Pick<
	Plan,
	"priceHibernatedHourlyCents" | "priceHourlyCents" | "priceMonthlyCents"
>;

const roundTo = (value: number, decimals: number): number => {
	const factor = 10 ** decimals;
	return Math.round(value * factor) / factor;
};

/**
 * A plan's prices at a price factor: the running rate rounded to 0.1¢,
 * the asleep rate to 0.01¢, and the monthly price down to the nearest
 * `x.99` (2999 × 1.35 = 4048.65 → 3999). A factor of 1 returns the base
 * prices unchanged.
 */
export function scalePlanPrices(plan: Plan, multiplier: number): PlanPrices {
	if (multiplier === 1) {
		return {
			priceHibernatedHourlyCents: plan.priceHibernatedHourlyCents,
			priceHourlyCents: plan.priceHourlyCents,
			priceMonthlyCents: plan.priceMonthlyCents,
		};
	}
	const monthly = Math.round(plan.priceMonthlyCents * multiplier);
	return {
		priceHibernatedHourlyCents: roundTo(
			plan.priceHibernatedHourlyCents * multiplier,
			2
		),
		priceHourlyCents: roundTo(plan.priceHourlyCents * multiplier, 1),
		priceMonthlyCents: Math.floor((monthly + 1) / 100) * 100 - 1,
	};
}

=======
// ---------------------------------------------------------------------------
// Price zones (pricing v2, 2026-11-28)
// ---------------------------------------------------------------------------

export const PriceZoneIdSchema = z.enum(["eu", "sin", "us"]);
export type PriceZoneId = z.infer<typeof PriceZoneIdSchema>;

export interface PriceZone {
	id: PriceZoneId;
	/** Locations billed at this zone's prices. */
	locations: readonly LocationId[];
	/** Factor on the Europe base prices in {@link PLANS}. */
	multiplier: number;
	name: string;
}

/**
 * Hetzner charges different prices per location, so plan prices follow:
 * the prices in {@link PLANS} are the Europe base (monthly caps costed on
 * Helsinki, the only EU location new servers are placed in since pricing
 * v3; Nuremberg and Falkenstein cost about 18% more), and every other zone
 * multiplies them. Hetzner's CPX prices on 2026-11-28: Singapore is 1.32
 * to 1.38 times Nuremberg; the US sells only the first CPX generation at
 * 1.64 to 1.83 times. At the v3 caps, Singapore × 1.35 is below its cost:
 * it needs its own prices before it opens (the margin gate checks every
 * zone with an open location).
 *
 * Billing charges the base prices only (one Polar meter price per plan
 * and state), so a zone with a multiplier other than 1 must stay out of
 * {@link LAUNCH_LOCATIONS} until billing charges its prices; `plans.test`
 * enforces this.
 */
export const PRICE_ZONES: Record<PriceZoneId, PriceZone> = {
	eu: {
		id: "eu",
		locations: EU_LOCATIONS,
		multiplier: 1,
		name: "Europe",
	},
	sin: {
		id: "sin",
		locations: ["sin"],
		multiplier: 1.35,
		name: "Singapore",
	},
	us: {
		id: "us",
		locations: ["ash", "hil"],
		multiplier: 1.8,
		name: "United States",
	},
};

export const PRICE_ZONE_LIST: PriceZone[] = Object.values(PRICE_ZONES);

/** The price zone of a location (every location is in exactly one). */
export function priceZoneOf(location: LocationId): PriceZone {
	const zone = PRICE_ZONE_LIST.find((candidate) =>
		candidate.locations.includes(location)
	);
	if (!zone) {
		throw new Error(`Location "${location}" has no price zone`);
	}
	return zone;
}

/** Factor on the Europe base prices for a location (1 in the EU). */
export function locationPriceMultiplier(location: LocationId): number {
	return priceZoneOf(location).multiplier;
}

/** The three customer prices of a plan, in USD cents. */
export type PlanPrices = Pick<
	Plan,
	"priceHibernatedHourlyCents" | "priceHourlyCents" | "priceMonthlyCents"
>;

const roundTo = (value: number, decimals: number): number => {
	const factor = 10 ** decimals;
	return Math.round(value * factor) / factor;
};

/**
 * A plan's prices at a price factor: the running rate rounded to 0.1¢,
 * the asleep rate to 0.01¢, and the monthly price down to the nearest
 * `x.99` (2999 × 1.35 = 4048.65 → 3999). A factor of 1 returns the base
 * prices unchanged.
 */
export function scalePlanPrices(plan: Plan, multiplier: number): PlanPrices {
	if (multiplier === 1) {
		return {
			priceHibernatedHourlyCents: plan.priceHibernatedHourlyCents,
			priceHourlyCents: plan.priceHourlyCents,
			priceMonthlyCents: plan.priceMonthlyCents,
		};
	}
	const monthly = Math.round(plan.priceMonthlyCents * multiplier);
	return {
		priceHibernatedHourlyCents: roundTo(
			plan.priceHibernatedHourlyCents * multiplier,
			2
		),
		priceHourlyCents: roundTo(plan.priceHourlyCents * multiplier, 1),
		priceMonthlyCents: Math.floor((monthly + 1) / 100) * 100 - 1,
	};
}

>>>>>>> origin/merge/alchemy-1210
/**
 * Whether a server may MOVE to this plan in this location (plan change,
 * free move off a retired plan, upgrade hint): the plan's server type for
 * that location exists there and the location is open. Billing charges
 * every location's own prices (usage meters per price zone, subscription
 * products per plan and zone), so every open location is billable.
 */
export function planBillableIn(plan: Plan, location: LocationId): boolean {
	return planAvailableIn(plan, location) && isLocationOpen(location);
}

export function formatCents(cents: number): string {
	return `$${(cents / 100).toFixed(2)}`;
}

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
