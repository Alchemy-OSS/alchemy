import type { PlanId } from "./plan-ids";

/**
 * The one switch of the plans v9 lineup (issue #4: Small, Medium, Medium
 * Plus, Large and Extra Large at one price in every region).
 *
 * - `false`: nothing changes. The plans before are sold, and the v9 plans
 *   exist in no list, API answer or price page.
 * - `true`: the v9 plans are sold in place of the plans before, which stay
 *   for the servers already on them.
 *
 * Before turning it on, create the five Polar products and set up the paid
 * hosts (docs: self-hosting, Unit economics, "Plans v9"). Do not turn it off
 * again once a server is on a v9 plan: its plan id would be unknown.
 *
 * Functions that depend on it take it as a last parameter, so tests cover
 * both states. This module imports no code, so light browser modules can
 * use it.
 */
export const PLANS_V9_ON_SALE = false as boolean;

/** The v9 plan recommended in place of a plan before it. */
const V9_IN_PLACE_OF: Partial<Record<PlanId, PlanId>> = {
	blaze: "large",
	colossus: "extra-large",
	ember: "medium",
	inferno: "large",
	spark: "small",
	titan: "extra-large",
};

/**
 * The plan recommended for a game, on sale: games and templates name a plan
 * before v9, mapped here once the v9 plans are on sale.
 */
export function recommendedPlanOnSale(
	id: PlanId,
	v9OnSale: boolean = PLANS_V9_ON_SALE
): PlanId {
	return v9OnSale ? (V9_IN_PLACE_OF[id] ?? id) : id;
}

/** {@link recommendedPlanOnSale} of a game; the same object when nothing changes. */
export function withRecommendedPlan<T extends { recommendedPlan: PlanId }>(
	game: T,
	v9OnSale: boolean = PLANS_V9_ON_SALE
): T {
	const recommendedPlan = recommendedPlanOnSale(game.recommendedPlan, v9OnSale);
	return recommendedPlan === game.recommendedPlan
		? game
		: { ...game, recommendedPlan };
}

/** {@link withRecommendedPlan} of a game table; the same table while the switch is off. */
export function withRecommendedPlans<
	Id extends string,
	Game extends { recommendedPlan: PlanId },
>(
	games: Record<Id, Game>,
	v9OnSale: boolean = PLANS_V9_ON_SALE
): Record<Id, Game> {
	if (!v9OnSale) {
		return games;
	}
	return Object.fromEntries(
		Object.entries<Game>(games).map(([id, game]) => [
			id,
			withRecommendedPlan(game, v9OnSale),
		])
	) as Record<Id, Game>;
}
