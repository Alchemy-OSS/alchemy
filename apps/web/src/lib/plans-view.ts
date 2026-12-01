import type { GameDefinition } from "@alchemy/shared/games";
import {
	formatCents,
	getPlan,
	LOCATION_LIST,
	type LocationId,
	type Plan,
	type PlanId,
	type PlanPrices,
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
 * nothing fits.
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

/** Where a plan can be deployed today ("Falkenstein, Helsinki, Nuremberg"). */
export function planRegionsLabel(plan: Plan): string {
	const cities = LOCATION_LIST.filter((location) =>
		planSellableIn(plan, location.id)
	).map((location) => location.city);
	return cities.length ? cities.join(", ") : "Not on sale";
}

/** Short plan name without the "(dedicated vCPU)" suffix ("Inferno"). */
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
 * (`planPricesIn`) so every region shows its own.
 */
export function planPriceLabel(
	prices: Pick<PlanPrices, "priceHourlyCents" | "priceMonthlyCents">,
	billingMode: BillingMode
): string {
	return billingMode === "usage"
		? `${formatRate(prices.priceHourlyCents)}/h`
		: `${formatCents(prices.priceMonthlyCents)}/mo`;
}
