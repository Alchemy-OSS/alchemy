import { z } from "zod";

import {
	ADDON_METER_STATES,
	addonForMeterState,
	STATIC_IP_ADDON as CATALOG_STATIC_IP_ADDON,
} from "./addons";
import type { GameDefinition } from "./games";

/**
 * Hosting plans. Each plan maps 1:1 onto a Hetzner Cloud server type so every
 * customer server is its own isolated VM. `polarSlug` is the slug used with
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

export const LocationIdSchema = z.enum([
	"fsn1",
	"nbg1",
	"hel1",
	"ash",
	"hil",
	"sin",
]);
export type LocationId = z.infer<typeof LocationIdSchema>;

/**
 * The EU locations: the base price zone (see {@link PRICE_ZONES}) and the
 * only ones that sell the cost-optimized CX server types.
 */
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
 * v5: locations open for new servers at launch (EU only). Plans still list
 * every location their server type exists in (existing servers keep
 * working there); new checkouts and creates are limited to these.
 */
export const LAUNCH_LOCATIONS = [
	...EU_LOCATIONS,
] as const satisfies readonly LocationId[];

/** v5 M5: shown as "coming soon" with a waitlist instead of being sold. */
export const COMING_SOON_LOCATIONS = [
	"ash",
	"hil",
	"sin",
] as const satisfies readonly LocationId[];

/** Whether new servers can be created in a location (v5). */
export function isLocationOpen(location: LocationId): boolean {
	return (LAUNCH_LOCATIONS as readonly LocationId[]).includes(location);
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

export const PlanSchema = z.object({
	/** Days a remote (offsite) backup is kept before the nightly sweep deletes it (v4 F2). */
	backupRetentionDays: z.number().int().min(0),
	/** Max remote (offsite) backups per server (v4 F2); 0 = offsite unavailable. */
	backupSlots: z.number().int().min(0),
	dedicatedCpu: z.boolean(),
	/** Local NVMe disk of the server type (OS + docker images). */
	diskGb: z.number().int(),
	hetznerServerType: z.string(),
	highlight: z.boolean().default(false),
	id: PlanIdSchema,
	/** Locations where `hetznerServerType` can be created. */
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

/** Memory reserved for the OS, Docker and the agent. */
export const SYSTEM_RESERVED_MEMORY_MB = 768;

/**
 * Lineup: four sellable shared-vCPU plans plus the dedicated-vCPU plans
 * kept for existing customers only.
 *
 * 2026-11-28 (pricing v2): the sellable plans moved from cost-optimized
 * CX (cx23 … cx53, almost never in stock) to Regular Performance CPX
 * (cpx22 / cpx32 / cpx42 / cpx62), which costs about 3.5 to 4.4 times as
 * much, so every price rose with it. The prices here are the Europe base
 * prices, costed on the most expensive EU location (Nuremberg and
 * Falkenstein) at Hetzner's prices of 2026-11-28, which include its 2026
 * price rises; other locations multiply them (see {@link PRICE_ZONES} and
 * {@link planInLocation}). `priceMonthlyCents` is the flat monthly price.
 * Re-check with `bun scripts/check-unit-economics.ts` before creating
 * Polar prices.
 *
 * Volumes shrank for new servers in v5 B1 (Spark 20 → 15, Ember 40 → 30,
 * Blaze 100 → 80); an existing Volume never shrinks because the
 * provisioner floors the size with {@link volumeFloorGb}.
 */
export const PLANS: Record<PlanId, Plan> = {
	blaze: {
		backupRetentionDays: 30,
		backupSlots: 10,
		dedicatedCpu: false,
		diskGb: 320,
		hetznerServerType: "cpx42",
		highlight: false,
		id: "blaze",
		locations: [...CPX_LOCATIONS],
		memoryMb: 16_384,
		metricsRetentionDays: 30,
		name: "Blaze",
		polarSlug: "blaze",
		priceHibernatedHourlyCents: 1,
		priceHourlyCents: 19.5,
		priceMonthlyCents: 10_799,
		recommendedFor: ["minecraft-java", "cs2"],
		sellable: true,
		vcpu: 8,
		volumeGb: 80,
	},
	colossus: {
		backupRetentionDays: 30,
		backupSlots: 20,
		dedicatedCpu: false,
		diskGb: 640,
		hetznerServerType: "cpx62",
		highlight: false,
		id: "colossus",
		locations: [...CPX_LOCATIONS],
		memoryMb: 32_768,
		metricsRetentionDays: 30,
		name: "Colossus",
		polarSlug: "colossus",
		priceHibernatedHourlyCents: 2,
		priceHourlyCents: 36.9,
		priceMonthlyCents: 19_999,
		recommendedFor: ["minecraft-java", "cs2"],
		sellable: true,
		vcpu: 16,
		volumeGb: 160,
	},
	ember: {
		backupRetentionDays: 14,
		backupSlots: 5,
		dedicatedCpu: false,
		diskGb: 160,
		hetznerServerType: "cpx32",
		highlight: true,
		id: "ember",
		locations: [...CPX_LOCATIONS],
		memoryMb: 8192,
		metricsRetentionDays: 30,
		name: "Ember",
		polarSlug: "ember",
		priceHibernatedHourlyCents: 0.4,
		priceHourlyCents: 9.9,
		priceMonthlyCents: 5799,
		recommendedFor: ["minecraft-java", "tf2"],
		sellable: true,
		vcpu: 4,
		volumeGb: 30,
	},
	inferno: {
		backupRetentionDays: 30,
		backupSlots: 10,
		dedicatedCpu: true,
		diskGb: 160,
		hetznerServerType: "ccx23",
		highlight: false,
		id: "inferno",
		locations: [...ALL_LOCATIONS],
		memoryMb: 16_384,
		metricsRetentionDays: 30,
		name: "Inferno (dedicated vCPU)",
		polarSlug: "inferno",
		priceHibernatedHourlyCents: 1.1,
		priceHourlyCents: 25,
		priceMonthlyCents: 14_999,
		recommendedFor: ["minecraft-java"],
		sellable: false,
		successorPlanId: "blaze",
		vcpu: 4,
		volumeGb: 100,
	},
	spark: {
		backupRetentionDays: 7,
		backupSlots: 3,
		dedicatedCpu: false,
		diskGb: 80,
		hetznerServerType: "cpx22",
		highlight: false,
		id: "spark",
		locations: [...CPX_LOCATIONS],
		memoryMb: 4096,
		metricsRetentionDays: 14,
		name: "Spark",
		polarSlug: "spark",
		priceHibernatedHourlyCents: 0.2,
		priceHourlyCents: 5.5,
		priceMonthlyCents: 2999,
		recommendedFor: ["minecraft-java", "minecraft-bedrock", "tf2"],
		sellable: true,
		vcpu: 2,
		volumeGb: 15,
	},
	titan: {
		backupRetentionDays: 30,
		backupSlots: 20,
		dedicatedCpu: true,
		diskGb: 240,
		hetznerServerType: "ccx33",
		highlight: false,
		id: "titan",
		locations: [...ALL_LOCATIONS],
		memoryMb: 32_768,
		metricsRetentionDays: 30,
		name: "Titan (dedicated vCPU)",
		polarSlug: "titan",
		priceHibernatedHourlyCents: 2.6,
		priceHourlyCents: 41,
		priceMonthlyCents: 24_999,
		recommendedFor: ["minecraft-java", "cs2"],
		sellable: false,
		successorPlanId: "colossus",
		vcpu: 8,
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

/**
 * Whether a server may MOVE to this plan in this location (plan change,
 * free move off a retired plan, upgrade hint): the plan's server type
 * exists there and billing can charge that location's prices. Billing has
 * one meter price per plan and state (the Europe base), so today that
 * means a location at the base price. Without this a server in Singapore
 * could move to a CPX plan at the Europe price, below our cost there.
 */
export function planBillableIn(plan: Plan, location: LocationId): boolean {
	return (
		planAvailableIn(plan, location) && locationPriceMultiplier(location) === 1
	);
}

/** A plan's customer prices in a location. */
export function planPricesIn(plan: Plan, location: LocationId): PlanPrices {
	return scalePlanPrices(plan, locationPriceMultiplier(location));
}

/**
 * The plan as sold in a location: the same plan with that location's
 * prices. Use it wherever a price is shown or checked for one location.
 */
export function planInLocation(plan: Plan, location: LocationId): Plan {
	return { ...plan, ...planPricesIn(plan, location) };
}

export interface LocationInfo {
	city: string;
	/** v5 M5: not open for new servers yet; the UI offers the waitlist. */
	comingSoon: boolean;
	country: string;
	flag: string;
	id: LocationId;
	/** v5 H5: the Hetzner network zone (one waker per zone). */
	networkZone: NetworkZone;
}

export const LOCATIONS: Record<LocationId, LocationInfo> = {
	ash: {
		city: "Ashburn, VA",
		comingSoon: true,
		country: "USA",
		flag: "🇺🇸",
		id: "ash",
		networkZone: "us-east",
	},
	fsn1: {
		city: "Falkenstein",
		comingSoon: false,
		country: "Germany",
		flag: "🇩🇪",
		id: "fsn1",
		networkZone: "eu-central",
	},
	hel1: {
		city: "Helsinki",
		comingSoon: false,
		country: "Finland",
		flag: "🇫🇮",
		id: "hel1",
		networkZone: "eu-central",
	},
	hil: {
		city: "Hillsboro, OR",
		comingSoon: true,
		country: "USA",
		flag: "🇺🇸",
		id: "hil",
		networkZone: "us-west",
	},
	nbg1: {
		city: "Nuremberg",
		comingSoon: false,
		country: "Germany",
		flag: "🇩🇪",
		id: "nbg1",
		networkZone: "eu-central",
	},
	sin: {
		city: "Singapore",
		comingSoon: true,
		country: "Singapore",
		flag: "🇸🇬",
		id: "sin",
		networkZone: "ap-southeast",
	},
};

/** The network zone of a location. */
export function networkZoneOf(location: LocationId): NetworkZone {
	return LOCATIONS[location].networkZone;
}

export const LOCATION_LIST = Object.values(LOCATIONS);

export function formatCents(cents: number): string {
	return `$${(cents / 100).toFixed(2)}`;
}

export type PlanChangeErrorCode =
	| "same_plan"
	/** v5 B1: the target plan is not sold any more (moving away from one is allowed). */
	| "not_sellable"
	| "unsupported_game"
	| "unavailable_in_location"
	| "volume_shrink";

export type PlanChangeCheck =
	| {
			/**
			 * v5 B1: a move from a non-sellable plan to its `successorPlanId`
			 * whose Volume is smaller: allowed, the server keeps its larger
			 * Volume (the deploy floors the size). Absent otherwise.
			 */
			keepsLargerVolume?: true;
			ok: true;
			/** The VM's server type changes (the VM is replaced on the next deploy). */
			serverTypeChanges: boolean;
			/** The Volume grows (in place; done while hibernated). */
			volumeGrows: boolean;
	  }
	| { code: PlanChangeErrorCode; message: string; ok: false };

/**
 * Validate a plan change (F6): the target plan must be sellable (v5 B1),
 * run the game, be sold in the server's location at a price billing can
 * charge ({@link planBillableIn}), and must not shrink the
 * data Volume (Hetzner Volumes can only grow; a smaller size would replace
 * it and lose data). Exception: the free move from a retired plan to its
 * `successorPlanId` keeps the larger Volume (`keepsLargerVolume`).
 * `currentVolumeGb` is the size actually provisioned (>= current plan's
 * volumeGb when a GS_VOLUME_GB floor was used).
 */
export function validatePlanChange(input: {
	current: Plan;
	currentVolumeGb?: number;
	game: GameDefinition;
	location: LocationId;
	target: Plan;
}): PlanChangeCheck {
	const { current, game, location, target } = input;
	const currentVolumeGb = Math.max(
		current.volumeGb,
		input.currentVolumeGb ?? 0
	);
	if (current.id === target.id) {
		return {
			code: "same_plan",
			message: `The server is already on ${target.name}`,
			ok: false,
		};
	}
	if (!target.sellable) {
		return {
			code: "not_sellable",
			message: `${target.name} is no longer offered`,
			ok: false,
		};
	}
	if (!planSupportsGame(target, game)) {
		return {
			code: "unsupported_game",
			message: `${target.name} does not have enough memory or disk for ${game.name}`,
			ok: false,
		};
	}
	if (!planBillableIn(target, location)) {
		return {
			code: "unavailable_in_location",
			message: `${target.name} is not available in ${LOCATIONS[location].city}`,
			ok: false,
		};
	}
	const successorMove = current.successorPlanId === target.id;
	if (target.volumeGb < currentVolumeGb && successorMove) {
		return {
			keepsLargerVolume: true,
			ok: true,
			serverTypeChanges: target.hetznerServerType !== current.hetznerServerType,
			volumeGrows: false,
		};
	}
	if (target.volumeGb < currentVolumeGb) {
		return {
			code: "volume_shrink",
			message: `${target.name} has a ${target.volumeGb} GB volume; your data volume is ${currentVolumeGb} GB and volumes cannot shrink`,
			ok: false,
		};
	}
	return {
		ok: true,
		serverTypeChanges: target.hetznerServerType !== current.hetznerServerType,
		volumeGrows: target.volumeGb > currentVolumeGb,
	};
}

// ---------------------------------------------------------------------------
// Free sleeping tier (v4 F10)
// ---------------------------------------------------------------------------

/**
 * The free trial is not a separate plan id (older clients parse `planId`
 * strictly): a trial server runs on {@link TRIAL.planId} (the cheapest
 * shared-vCPU type) with `GameServerDto.trial` set and billing mode
 * "free". Each user gets {@link TRIAL.freeHours} running hours in total
 * (`User.freeHoursRemaining`, decremented by the usage metering loop per
 * running minute; hibernated time is free). At 0 the server is hibernated,
 * wakes are refused (`WakeResponse.reason: "trial_exhausted"`, the waker
 * shows {@link TRIAL.exhaustedMessage}) until the owner upgrades it with
 * `POST /api/servers/:id/plan` (which ends the trial and starts billing).
 *
 * Creating a trial server needs a verified email, at most
 * {@link TRIAL.maxServersPerUser} live trial servers, and a Turnstile token
 * when Turnstile is configured. Trial servers auto-hibernate after
 * {@link TRIAL.idleMinutes} idle minutes (not user-adjustable), have no
 * offsite backups, SFTP or extra ports, and are deleted after
 * {@link TRIAL.inactiveDeleteDays} days without a running minute (owner
 * warned {@link TRIAL.deletionWarningDays} days before by email and the
 * `server.deletion_scheduled` notification).
 *
 * v5: 12 free hours, deleted after 7 unused days (warned 2 days before).
 * Trial servers never get a Floating IP (`staticIp: false`, the stack runs
 * with `GS_STABLE_IP=false`, so the connect address may change on wake)
 * and never auto-wake (`autoWake: false`; PATCH `autoWake` and `staticIp`
 * are refused). Upgrading with `POST /api/servers/:id/plan` lifts both.
 */
export const TRIAL = {
	/** v5: trial servers never wake on connect. */
	autoWake: false,
	backupSlots: 0,
	deletionWarningDays: 2,
	exhaustedMessage: "Free hours used up - upgrade in the panel to wake",
	freeHours: 12,
	games: ["minecraft-java", "minecraft-bedrock"],
	idleMinutes: 10,
	inactiveDeleteDays: 7,
	maxServersPerUser: 1,
	metricsRetentionDays: 1,
	planId: "spark",
	/** v5: trial servers never get a Floating IP (`GS_STABLE_IP=false`). */
	staticIp: false,
} as const satisfies {
	autoWake: boolean;
	backupSlots: number;
	deletionWarningDays: number;
	exhaustedMessage: string;
	freeHours: number;
	games: readonly string[];
	idleMinutes: number;
	inactiveDeleteDays: number;
	maxServersPerUser: number;
	metricsRetentionDays: number;
	planId: PlanId;
	staticIp: boolean;
};

/** Notify trial owners when their remaining free hours drop below this. */
export const TRIAL_LOW_HOURS_THRESHOLD = 2;

/** Whether a game can be deployed as a trial. */
export function trialSupportsGame(gameId: string): boolean {
	return (TRIAL.games as readonly string[]).includes(gameId);
}

/** Per-server limits derived from the plan, with trial overrides. */
export interface ServerLimits {
	backupRetentionDays: number;
	backupSlots: number;
	/** Auto-hibernate is forced on with this idle time (trial); null = user setting. */
	forcedIdleMinutes: number | null;
	maxExtraPorts: number;
	metricsRetentionDays: number;
	sftp: boolean;
	/** v5 B2: the Static IP add-on (and with it auto-wake) can be enabled. */
	staticIpAllowed: boolean;
}

/** Extra ports allowed on paid plans (see `@alchemy/shared/ports`). */
const PAID_MAX_EXTRA_PORTS = 5;

export function serverLimits(plan: Plan, trial: boolean): ServerLimits {
	if (trial) {
		return {
			backupRetentionDays: 0,
			backupSlots: TRIAL.backupSlots,
			forcedIdleMinutes: TRIAL.idleMinutes,
			maxExtraPorts: 0,
			metricsRetentionDays: TRIAL.metricsRetentionDays,
			sftp: false,
			staticIpAllowed: TRIAL.staticIp,
		};
	}
	return {
		backupRetentionDays: plan.backupRetentionDays,
		backupSlots: plan.backupSlots,
		forcedIdleMinutes: null,
		maxExtraPorts: PAID_MAX_EXTRA_PORTS,
		metricsRetentionDays: plan.metricsRetentionDays,
		sftp: true,
		staticIpAllowed: true,
	};
}

export const TrialStatusDtoSchema = z.object({
	/** The user may create a trial server now. */
	eligible: z.boolean(),
	freeHoursRemaining: z.number().min(0),
	freeHoursTotal: z.number().int(),
	/** Why not eligible. */
	reason: z
		.enum([
			"email_unverified",
			"already_has_trial",
			"hours_exhausted",
			"disabled",
			/** The (canonical) email already started a trial on another account. */
			"email_used",
			/** The network (IPv4 address / IPv6 /64) used up its trials. */
			"network_limit",
		])
		.nullable(),
	/** The user's live trial server, if any. */
	serverId: z.string().nullable(),
});
export type TrialStatusDto = z.infer<typeof TrialStatusDtoSchema>;

// ---------------------------------------------------------------------------
// Static IP add-on and usage billing (v5 B2, H3)
// ---------------------------------------------------------------------------

/**
 * v5 B2: the Floating IPv4 is an opt-in add-on. With it the server keeps
 * one IPv4 across hibernate/wake and plan changes, and wake-on-connect is
 * possible (the IP moves to the zone's waker while hibernated). Without
 * it the stack runs with `GS_STABLE_IP=false`: no Floating IP, the
 * connect address may change on every wake (DNS names follow it), and
 * `autoWake` cannot be enabled.
 *
 * Defined in the add-on catalog (`@alchemy/shared/addons`), re-exported
 * here for existing imports.
 */
export const STATIC_IP_ADDON = CATALOG_STATIC_IP_ADDON;

/** v5: usage-mode invoices are at least this much per month (USD cents). */
export const USAGE_MINIMUM_MONTHLY_CENTS = 300;

/**
 * v5: Polar event carrying a usage account's monthly shortfall
 * (`metadata.cents`, the minimum minus metered usage). Polar prices it with a
 * meter summing `metadata.cents` at $0.01 per unit; no separate Polar minimum.
 */
export const USAGE_MINIMUM_EVENT_NAME = "gameserver.minimum";

/**
 * v5 H3: Hetzner bills every started hour of a VM, and each wake creates a
 * new VM, so a VM's running time is billed in whole hours of at least 60
 * minutes.
 */
export const MIN_BILLED_RUNNING_MINUTES_PER_VM = 60;

/**
 * Running minutes billed for one VM lifetime (create → delete): rounded up
 * to whole hours, at least {@link MIN_BILLED_RUNNING_MINUTES_PER_VM}.
 * 10 → 60, 60 → 60, 70 → 120. Zero or negative lifetimes bill nothing.
 */
export function billedRunningMinutes(vmLifetimeMinutes: number): number {
	if (!(vmLifetimeMinutes > 0)) {
		return 0;
	}
	const hours = Math.ceil(
		vmLifetimeMinutes / MIN_BILLED_RUNNING_MINUTES_PER_VM
	);
	return Math.max(1, hours) * MIN_BILLED_RUNNING_MINUTES_PER_VM;
}

/** v5 H3: idle auto-hibernate fires this many minutes before a billed hour ends. */
export const HIBERNATE_BEFORE_HOUR_END_MINUTES = 5;

/**
 * v5 H3: when idle auto-hibernate should fire, in minutes since the VM's
 * `vmCreatedAt`: the first `k × 60 − 5` (k ≥ 1) at or after
 * `idleExpiredAtMinutes` (the minute the idle timeout ran out), so a
 * started hour that is paid anyway is used up. 10 → 55, 55 → 55, 56 → 115.
 * A manual hibernate stays immediate.
 */
export function idleHibernateAtMinutes(idleExpiredAtMinutes: number): number {
	const hour = MIN_BILLED_RUNNING_MINUTES_PER_VM;
	const k = Math.max(
		1,
		Math.ceil(
			(Math.max(0, idleExpiredAtMinutes) + HIBERNATE_BEFORE_HOUR_END_MINUTES) /
				hour
		)
	);
	return k * hour - HIBERNATE_BEFORE_HOUR_END_MINUTES;
}

/**
 * Usage meter states: `running` / `hibernated`, plus one per add-on from
 * the catalog, metered in parallel (v5 B2: `static_ip`, every minute the
 * Floating IP exists).
 */
export const UsageMeterStateSchema = z.enum([
	"running",
	"hibernated",
	...ADDON_METER_STATES,
]);
export type UsageMeterState = z.infer<typeof UsageMeterStateSchema>;

/** Hourly usage price of a meter state, in USD cents. */
export function usageRateCents(plan: Plan, state: UsageMeterState): number {
	switch (state) {
		case "running":
			return plan.priceHourlyCents;
		case "hibernated":
			return plan.priceHibernatedHourlyCents;
		default:
			// Add-on states (v5 B2 `static_ip`): the catalog's hourly price.
			return addonForMeterState(state)?.priceHourlyCents ?? 0;
	}
}

/** Price per minute for a Polar meter (cents / 60), as Polar's meter needs it. */
export function pricePerMinuteCents(hourlyCents: number): number {
	return hourlyCents / 60;
}

/** Monthly subscription price of a server: plan plus the add-on when on. */
export function subscriptionMonthlyCents(
	plan: Plan,
	options: { staticIp: boolean }
): number {
	return (
		plan.priceMonthlyCents +
		(options.staticIp ? STATIC_IP_ADDON.priceMonthlyCents : 0)
	);
}
