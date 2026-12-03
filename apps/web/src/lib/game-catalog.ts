import { HOSTED_GAME_LIST } from "@alchemy/shared/game-templates";
import { type GameDefinition, isBetaGame, isLegacyGameId } from "@alchemy/shared/games";

/**
 * Game order and beta copy for every place that lets a customer pick a
 * game or lists games with detail (deploy wizard, game page, pricing).
 */

/**
 * Games in picker order: the four long-standing games first, in catalog
 * order, then the newer games by name.
 */
export function gamesInPickerOrder(
	games: readonly GameDefinition[] = HOSTED_GAME_LIST
): GameDefinition[] {
	const established = games.filter((game) => isLegacyGameId(game.id));
	const newer = games
		.filter((game) => !isLegacyGameId(game.id))
		.sort((a, b) => a.name.localeCompare(b.name, "en"));
	return [...established, ...newer];
}

/** The picker order of the whole catalog, computed once. */
export const PICKER_GAMES: readonly GameDefinition[] = gamesInPickerOrder();

/** Text of the small badge next to a beta game's name. */
export const BETA_BADGE_LABEL = "Beta";

/** One sentence under the title of a beta game's page. */
export const BETA_GAME_NOTE =
	"Beta: this game is new on Alchemy. Tell us if something does not work.";

/** Whether a game shows the "Beta" badge. */
export function showsBetaBadge(game: Pick<GameDefinition, "beta">): boolean {
	return isBetaGame(game);
}
