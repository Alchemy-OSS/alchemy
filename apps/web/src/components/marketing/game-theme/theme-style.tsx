import { GAME_THEME_CARD_CSS, GAME_THEME_PAGE_CSS } from "./theme-css";

/**
 * The theme of one game page. React hoists a `<style>` with `href` and
 * `precedence` into the head, once. Each theme stays out of the global
 * stylesheet, so a game page loads only its own.
 */
export function GamePageThemeStyle({ gameId }: { gameId: string }) {
	const css = GAME_THEME_PAGE_CSS[gameId];
	if (!css) {
		return null;
	}
	return (
		// biome-ignore lint/suspicious/noUnknownAttribute: React 19 hoistable style.
		<style href={`game-theme-${gameId}`} precedence="default">
			{css}
		</style>
	);
}

/** Card colours and display faces of every game, for the games index. */
export function GameCardThemeStyle() {
	return (
		// biome-ignore lint/suspicious/noUnknownAttribute: React 19 hoistable style.
		<style href="game-theme-cards" precedence="default">
			{Object.values(GAME_THEME_CARD_CSS).join("")}
		</style>
	);
}
