import { GAME_LIST, type GameDefinition, type GameTier } from "./games";
import { isPassedGame } from "./games-passed";

/**
 * Game tiers and the games the platform offers in public.
 *
 * Only the games of the passed list (`./games-passed`) are offered: they
 * appear where customers or crawlers pick or read about games (the deploy
 * wizard, the marketing pages, the sitemap and SEO data, the docs site and
 * the phone app), and the API creates servers only for them. Every such
 * list reads {@link OFFERED_GAME_LIST} (or filters with
 * {@link offeredGames}) instead of `GAME_LIST`. A template game stays in the
 * registry, unlisted and refused, until its boot test passes and its id is
 * added to the passed list.
 */

/** What the platform offers for a game, with the default (`full`) applied. */
export function gameTier(game: Pick<GameDefinition, "tier">): GameTier {
	return game.tier ?? "full";
}

/** Whether a game comes from a community template (see `GameTier`). */
export function isCommunityGame(game: Pick<GameDefinition, "tier">): boolean {
	return gameTier(game) === "community";
}

/** The games of `games` that may be offered in public: the passed ones. */
export function offeredGames<T extends Pick<GameDefinition, "id">>(
	games: readonly T[]
): T[] {
	return games.filter((game) => isPassedGame(game.id));
}

/** The offered games of the catalog, in catalog order. */
export const OFFERED_GAME_LIST: readonly GameDefinition[] =
	offeredGames(GAME_LIST);

/** The game with this id when it is offered in public, else `undefined`. */
export function getOfferedGame(id: string): GameDefinition | undefined {
	return OFFERED_GAME_LIST.find((game) => game.id === id);
}
