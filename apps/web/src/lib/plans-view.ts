import type { GameDefinition } from "@alchemy/shared/games";
import {
	planInLocation,
	planPriceRegions,
} from "@alchemy/shared/location-prices";
import {
	formatCents,
	getPlan,
	LOCATION_LIST,
	LOCATIONS,
	type LocationId,
	LocationIdSchema,
	type LocationInfo,
	type Plan,
	type PlanId,
	PRICE_ZONE_LIST,
	PRICE_ZONES,
	type PriceZone,
	planAvailableIn,
	planSellableIn,
	planSupportsGame,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";

import { formatRate } from "@/lib/format";

export type BillingMode = "subscription" | "usage" | "free";

/**
 * The plan marked "Popular" (v3 U1): the middle tier of the price-sorted
 * list of plans on sale (v5 B1: retired plans never get the badge).
 */
export function popularPlanId(
	plans: readonly Plan[] = SELLABLE_PLAN_LIST
): PlanId {
	const middle = plans[Math.floor((plans.length - 1) / 2)];
	if (!middle) {
		throw new Error("No plans configured");
	}
	return middle.id;
}

export const POPULAR_PLAN_ID: PlanId = popularPlanId();

/** Whether `plan` is the one plan recommended (star badge) for `game`. */
export function isRecommendedPlan(
	plan: Pick<Plan, "id">,
	game: Pick<GameDefinition, "recommendedPlan"> | undefined
): boolean {
	return Boolean(game && game.recommendedPlan === plan.id);
}

/**
 * The plan preselected in the deploy wizard for `game`: its recommended plan
 * when that plan is on sale, runs the game (and is sold in `location`, if
 * one is chosen), otherwise the cheapest sellable plan that does. Null when
 * nothing fits, e.g. in a coming-soon region (the wizard offers the
 * waitlist there).
 */
export function defaultPlanFor(
	game: GameDefinition,
	location: LocationId | null = null
): PlanId | null {
	const fits = (plan: Plan) =>
		plan.sellable &&
		planSupportsGame(plan, game) &&
		(location === null || planSellableIn(plan, location));
	const recommended = getPlan(game.recommendedPlan);
	if (recommended && fits(recommended)) {
		return recommended.id;
	}
	return SELLABLE_PLAN_LIST.find(fits)?.id ?? null;
}

/**
 * A server's (or deploy draft's) plan as sold in its location (prices,
 * server type, vCPU, disk); the Europe plan when the location is unknown.
 */
export function serverPlan(server: {
	location?: string | null;
	planId: string | null;
}): Plan | undefined {
	const plan = server.planId ? getPlan(server.planId) : undefined;
	const location = LocationIdSchema.safeParse(server.location);
	return plan && location.success ? planInLocation(plan, location.data) : plan;
}

/** The plan a server moves to at its renewal, priced in its location. */
export function pendingServerPlan(server: {
	location?: string | null;
	pendingPlanId?: string | null;
}): Plan | undefined {
	return serverPlan({ ...server, planId: server.pendingPlanId ?? null });
}

/** The regions a plan can be deployed in today. */
export function planRegions(plan: Plan): LocationInfo[] {
	return LOCATION_LIST.filter((location) => planSellableIn(plan, location.id));
}

/**
 * One price zone of a plan ("Europe", "United States", "Singapore"): its
 * locations, the plan as sold there, and what the zone adds to the Europe
 * base price. Hetzner charges more outside Europe, so the add-on follows
 * Hetzner's price for the plan's server in that zone.
 */
export interface PlanZonePrice {
	/** What the zone adds to the base, per running hour, in cents. */
	extraHourlyCents: number;
	/** What the zone adds to the base, per month, in cents. */
	extraMonthlyCents: number;
	/** Locations of the zone where the plan is sold. */
	locations: LocationInfo[];
	/** The plan with the zone's prices, server type and specs. */
	plan: Plan;
	/** Where the zone's server differs from Europe's ("3 vCPU (Europe 2)"). */
	specNotes: string[];
	zone: PriceZone;
}

/**
 * Where a plan is sold, one row per price zone (Europe, United States,
 * Singapore), each with its add-on over the Europe price, from the shared
 * `planPriceRegions`.
 */
export function planZonePrices(plan: Plan): PlanZonePrice[] {
	return planPriceRegions(plan).map((region) => ({
		extraHourlyCents: Math.max(
			0,
			region.plan.priceHourlyCents - plan.priceHourlyCents
		),
		extraMonthlyCents: Math.max(
			0,
			region.plan.priceMonthlyCents - plan.priceMonthlyCents
		),
		locations: region.locations,
		plan: region.plan,
		specNotes: zoneSpecNotes(plan, region.plan),
		zone: PRICE_ZONES[region.zone],
	}));
}

/**
 * What a zone row of a plan card says: "Base price" in Europe, else the
 * zone's add-on ("+$19.00/mo" monthly, "+$0.035/h" hourly).
 */
export function zonePriceLabel(
	row: Pick<PlanZonePrice, "extraHourlyCents" | "extraMonthlyCents">,
	billing: "monthly" | "usage"
): string {
	if (billing === "monthly") {
		return row.extraMonthlyCents > 0
			? `+${formatCents(row.extraMonthlyCents)}/mo`
			: "Base price";
	}
	return row.extraHourlyCents > 0
		? `+${formatRate(row.extraHourlyCents)}/h`
		: "Base price";
}

/**
 * The specs of a plan as sold in another zone that differ from Europe's
 * ("3 vCPU (Europe 2)", "240 GB system disk (Europe 320)"). Memory and the
 * world storage are the same everywhere; Hetzner's US servers differ in
 * vCPU and system disk.
 */
export function zoneSpecNotes(
	base: Pick<Plan, "diskGb" | "vcpu">,
	there: Pick<Plan, "diskGb" | "vcpu">
): string[] {
	return [
		there.vcpu === base.vcpu
			? null
			: `${there.vcpu} vCPU (Europe ${base.vcpu})`,
		there.diskGb === base.diskGb
			? null
			: `${there.diskGb} GB system disk (Europe ${base.diskGb})`,
	].filter((note): note is string => note !== null);
}

/** Where a plan can be deployed today ("Europe, United States and Singapore"). */
export function planRegionsLabel(plan: Plan): string {
	const zones = planZonePrices(plan).map((row) => row.zone.name);
	return zones.length === 0 ? "Not on sale" : joinList(zones);
}

/** "a, b and c" (an Oxford-free list for copy). */
function joinList(items: readonly string[]): string {
	return items.length <= 1
		? (items[0] ?? "")
		: `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/**
 * Every region with its cities, for copy: "Europe (Falkenstein, Nuremberg
 * and Helsinki), the United States (Ashburn, VA and Hillsboro, OR) and Singapore".
 */
export function regionCitiesSummary(): string {
	return joinList(
		PRICE_ZONE_LIST.map((zone) => {
			const cities = zone.locations.map((id) => LOCATIONS[id].city);
			const name = zone.id === "us" ? `the ${zone.name}` : zone.name;
			return cities.length === 1 && cities[0] === zone.name
				? name
				: `${name} (${joinList(cities)})`;
		})
	);
}

/**
 * What a location adds to a plan's Europe price ("+$24.00/mo", "+$0.04/h"),
 * or "Base price" where it adds nothing. Usage billing shows the hourly
 * add-on, every other mode the monthly one. Undefined where the plan's
 * server type is not sold, so no price is promised there.
 */
export function locationExtraLabel(
	plan: Plan,
	location: LocationId,
	billing: BillingMode
): string | undefined {
	if (!planAvailableIn(plan, location)) {
		return undefined;
	}
	const there = planInLocation(plan, location);
	if (billing === "usage") {
		const extra = there.priceHourlyCents - plan.priceHourlyCents;
		return extra > 0 ? `+${formatRate(extra)}/h` : "Base price";
	}
	const extra = there.priceMonthlyCents - plan.priceMonthlyCents;
	return extra > 0 ? `+${formatCents(extra)}/mo` : "Base price";
}

/** Cities in a line of text ("Falkenstein, Helsinki and Nuremberg"). */
export function citiesLabel(locations: readonly Pick<LocationInfo, "city">[]) {
	const cities = locations.map((location) => location.city);
	return cities.length <= 1
		? (cities[0] ?? "")
		: `${cities.slice(0, -1).join(", ")} and ${cities.at(-1)}`;
}

/** Short plan name without the "(dedicated vCPU)" suffix ("Large Dedicated"). */
export function shortPlanName(plan: Pick<Plan, "name">): string {
	return plan.name.split(" (")[0] ?? plan.name;
}

/**
 * CPU line for a plan (v5 H10): shared plans share host CPU time with other
 * machines; dedicated plans reserve vCPUs, not physical cores.
 */
export function cpuLabel(plan: Pick<Plan, "dedicatedCpu" | "vcpu">): string {
	return `${plan.vcpu} ${plan.dedicatedCpu ? "dedicated" : "shared"} vCPU`;
}

/** Whether billing is still off, so prices carry the "Billing opens at launch" note. */
export function isFreeBilling(mode: BillingMode | undefined): boolean {
	return mode === "free";
}

export const FREE_PRICE_LABEL = "Billing opens at launch";
export const FREE_PRICE_NOTE =
	"These are the prices you will pay, by the hour or by the month. Cancel anytime.";
