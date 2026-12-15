import type { GameDefinition } from "@alchemy/shared/games";
import { searchItems } from "@alchemy/shared/word-search";

import { GAME_GENRES, gameGenre } from "@/lib/game-genres";

/**
 * One search rule for every long list of games (deploy wizard, extra
 * servers, admin servers, phone games menu, home page, pricing table, the
 * games page): the rule of `@alchemy/shared/word-search` over the game's
 * name, short name, id and genre. The docs site uses the same rule.
 */

type SearchableGame = Pick<GameDefinition, "id" | "name" | "shortName">;

const GENRE_LABEL = new Map<string, string>(
	GAME_GENRES.map((genre) => [genre.id, genre.label])
);

/** The lower-case words a game is found by. */
export function gameSearchText(game: SearchableGame): string {
	const genre = gameGenre(game.id);
	return [game.name, game.shortName, game.id, genre && GENRE_LABEL.get(genre)]
		.filter(Boolean)
		.join(" ")
		.toLowerCase();
}

/** The games that match a search, best first; all for a blank one. */
export function filterGames<T extends SearchableGame>(
	games: readonly T[],
	query: string
): T[] {
	return searchItems(games, query, gameSearchText);
}

/** "1 game", "12 games": the count read out after each search. */
export function gameCountText(count: number): string {
	return count === 1 ? "1 game" : `${count} games`;
}
