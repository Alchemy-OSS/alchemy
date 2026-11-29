import type { GameId } from "@alchemy/shared/games";
import type { Plan, PlanId } from "@alchemy/shared/plans";

/**
 * Game flavoured display names for the four plans on sale, smallest first:
 * a ladder every player of that game already knows the order of.
 *
 * Display only. Plan ids, billing, invoices and the pricing page keep the
 * plan's own name (`plan.name`); a game that has no entry here does too.
 */
const LADDER: readonly PlanId[] = ["spark", "ember", "blaze", "colossus"];

const GAME_LADDERS: Partial<Record<GameId, readonly string[]>> = {
	// Competitive ranks, bottom to top.
	cs2: ["Silver", "Gold Nova", "Master Guardian", "Global Elite"],
	// Tool tiers, in crafting order.
	"minecraft-bedrock": ["Wood", "Stone", "Iron", "Diamond"],
	"minecraft-java": ["Wood", "Stone", "Iron", "Diamond"],
	// Classes from lightest to heaviest, then the charge on top.
	tf2: ["Scout", "Soldier", "Heavy", "Über"],
};

/** The game's own name for `plan`, or undefined when it has none. */
export function gamePlanName(
	plan: Pick<Plan, "id">,
	gameId: string | undefined
): string | undefined {
	const ladder = gameId ? GAME_LADDERS[gameId as GameId] : undefined;
	const step = LADDER.indexOf(plan.id);
	return step === -1 ? undefined : ladder?.[step];
}

/** The name to show for `plan` where the game is known. */
export function planNameFor(
	plan: Pick<Plan, "id" | "name">,
	gameId: string | undefined
): string {
	return gamePlanName(plan, gameId) ?? plan.name;
}
