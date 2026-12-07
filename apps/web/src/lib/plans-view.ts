import type { GameDefinition } from "@alchemy/shared/games";
import {
	formatCents,
	getPlan,
	type LocationId,
	type LocationInfo,
	OPEN_LOCATION_LIST,
	type Plan,
	type PlanId,
	type PlanPrices,
	PRICE_ZONE_LIST,
	type PriceZone,
	planAvailableIn,
	planInLocation,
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

/** The regions a plan can be deployed in today. */
export function planRegions(plan: Plan): LocationInfo[] {
	return OPEN_LOCATION_LIST.filter((location) =>
		planSellableIn(plan, location.id)
	);
}

/**
 * One price zone of a plan: its open locations, the plan as sold there,
 * and what the zone adds to the Europe base price. Hetzner charges more
 * outside Europe, so the add-on follows Hetzner's price for the plan's
 * server in that zone.
 */
export interface PlanZonePrice {
	/** What the zone adds to the base, per running hour, in cents. */
	extraHourlyCents: number;
	/** What the zone adds to the base, per month, in cents. */
	extraMonthlyCents: number;
	/** Open locations of the zone that run this plan. */
	locations: LocationInfo[];
	/** Whether a new server of this plan can be deployed in the zone today. */
	open: boolean;
	/** The plan with the zone's prices. */
	plan: Plan;
	zone: PriceZone;
}

/**
 * Where a plan runs, one row per price zone (Europe first), each with its
 * add-on over the Europe price. Only open regions count
 * (`isLocationOpen`): a zone without one is left out. `open` is false
 * for a retired plan, which is not sold anywhere.
 */
export function planZonePrices(plan: Plan): PlanZonePrice[] {
	return PRICE_ZONE_LIST.flatMap((zone) => {
		const locations = OPEN_LOCATION_LIST.filter(
			(location) =>
				zone.locations.includes(location.id) &&
				planAvailableIn(plan, location.id)
		);
		const [first] = locations;
		if (!first) {
			return [];
		}
		const zonePlan = planInLocation(plan, first.id);
		return [
			{
				extraHourlyCents: Math.max(
					0,
					zonePlan.priceHourlyCents - plan.priceHourlyCents
				),
				extraMonthlyCents: Math.max(
					0,
					zonePlan.priceMonthlyCents - plan.priceMonthlyCents
				),
				locations,
				open: locations.some((location) => planSellableIn(plan, location.id)),
				plan: zonePlan,
				zone,
			},
		];
	});
}

/** Where a plan can be deployed today ("Europe and United States"). */
export function planRegionsLabel(plan: Plan): string {
	const zones = planZonePrices(plan)
		.filter((row) => row.open)
		.map((row) => row.zone.name);
	if (zones.length === 0) {
		return "Not on sale";
	}
	return zones.length === 1
		? (zones[0] ?? "")
		: `${zones.slice(0, -1).join(", ")} and ${zones.at(-1)}`;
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

/**
 * A plan's price as one short label in the billing mode shown: "$0.035/h"
 * on usage billing, otherwise "$19.99/mo". Pass the prices of the region
 * (`planPricesIn`) where a region is chosen.
 */
export function planPriceLabel(
	prices: Pick<PlanPrices, "priceHourlyCents" | "priceMonthlyCents">,
	billingMode: BillingMode
): string {
	return billingMode === "usage"
		? `${formatRate(prices.priceHourlyCents)}/h`
		: `${formatCents(prices.priceMonthlyCents)}/mo`;
}
