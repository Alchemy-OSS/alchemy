import type { GameDefinition } from "@alchemy/shared/games";
import { planSupportsGame, SELLABLE_PLAN_LIST } from "@alchemy/shared/plans";

/** Cheapest monthly price of a plan that can run `game`, in cents. */
export function startingPrice(game: GameDefinition): number | null {
	const prices = SELLABLE_PLAN_LIST.filter((plan) =>
		planSupportsGame(plan, game)
	).map((plan) => plan.priceMonthlyCents);
	return prices.length ? Math.min(...prices) : null;
}
