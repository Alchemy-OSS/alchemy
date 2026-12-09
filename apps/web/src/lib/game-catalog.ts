import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import { type GameDefinition, isLegacyGameId } from "@alchemy/shared/games";

/**
 * Game order for every place that lets a customer pick a game or lists
 * games with detail (deploy wizard, game page, pricing).
 */

/**
 * Games in picker order: the four long-standing games first, in catalog
 * order, then the newer games by name.
 */
export function gamesInPickerOrder(
	games: readonly GameDefinition[] = OFFERED_GAME_LIST
): GameDefinition[] {
	const established = games.filter((game) => isLegacyGameId(game.id));
	const newer = games
		.filter((game) => !isLegacyGameId(game.id))
		.sort((a, b) => a.name.localeCompare(b.name, "en"));
	return [...established, ...newer];
}

/** The picker order of the whole catalog, computed once. */
export const PICKER_GAMES: readonly GameDefinition[] = gamesInPickerOrder();
