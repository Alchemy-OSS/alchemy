import { HOSTED_GAME_LIST } from "@alchemy/shared/game-templates";
import { type GameDefinition } from "@alchemy/shared/games";

/**
 * Internal links between the public pages, built from the game catalog so
 * every game links to every other one and to its own docs page.
 */

/** Every game except the one shown, in catalog order. */
export function otherGames(
	game: Pick<GameDefinition, "id">,
	games: readonly GameDefinition[] = HOSTED_GAME_LIST
): GameDefinition[] {
	return games.filter((candidate) => candidate.id !== game.id);
}

/**
 * Path of the game's setup guide on the docs site. The docs keep one page
 * per game at `content/docs/games/<id>.mdx` (a test checks each one exists).
 */
export function gameDocsPath(game: Pick<GameDefinition, "id">): string {
	return `/docs/games/${game.id}`;
}
