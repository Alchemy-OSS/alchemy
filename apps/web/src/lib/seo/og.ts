import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import type { GameDefinition, GameId } from "@alchemy/shared/games";
import { TAGLINE } from "@alchemy/shared/github";
import {
	formatCents,
	type Plan,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";

import { shortGameNamesLine } from "@/lib/copy";
import { showsHourly } from "@/lib/plans-view";

import { SITE_NAME } from "./metadata";
import { GAME_OG_PALETTES } from "./og-colors";
import { lowestMonthlyCents, plansForGame } from "./pages";

/**
 * What the share cards (`opengraph-image.tsx` files) show. Pure, so the text
 * and colours are tested; `components/seo/og-card.tsx` draws them.
 */

export const OG_SIZE = { height: 630, width: 1200 } as const;

export interface OgColors {
	/** Accent line and highlights. */
	accent: string;
	background: string;
	foreground: string;
	/** Secondary text. */
	muted: string;
}

export interface OgCardModel {
	colors: OgColors;
	/** Bottom line: games and the starting price. */
	footer: string;
	/** Large text in the middle. */
	title: string;
}

/** The root card: pure black, as the site's own share card has always been. */
export const ROOT_OG_COLORS: OgColors = {
	accent: "#ffffff",
	background: "#000000",
	foreground: "#ffffff",
	muted: "#a1a1a1",
};

/**
 * Dark-mode colours of each game page theme (see `og-colors.ts`). A game
 * without a theme uses the root colours.
 */
export const GAME_OG_COLORS: Partial<Record<GameId, OgColors>> =
	Object.fromEntries(
		Object.entries(GAME_OG_PALETTES).map(
			([id, [background, foreground, accent, muted]]) => [
				id,
				{ accent, background, foreground, muted },
			]
		)
	);

/** "from $X a month", or "" when no plan is on sale. */
export function fromPerMonth(plans: readonly Plan[]): string {
	const cents = lowestMonthlyCents(plans);
	return cents === null ? "" : `from ${formatCents(cents)} a month`;
}

function joinParts(parts: readonly string[]): string {
	return parts.filter(Boolean).join(" · ");
}

/**
 * The plain card: the tagline, then the first game names, "N more" for the
 * rest (more games: the full list would not fit one line) and the lowest price.
 */
export function rootOgCard(
	plans: readonly Plan[] = SELLABLE_PLAN_LIST,
	games: readonly GameDefinition[] = OFFERED_GAME_LIST
): OgCardModel {
	return {
		colors: ROOT_OG_COLORS,
		footer: joinParts([shortGameNamesLine(" · ", games), fromPerMonth(plans)]),
		title: TAGLINE,
	};
}

export function gameOgCard(
	game: GameDefinition,
	plans: readonly Plan[] = SELLABLE_PLAN_LIST
): OgCardModel {
	return {
		colors: GAME_OG_COLORS[game.id] ?? ROOT_OG_COLORS,
		footer: joinParts([
			`${game.shortName} servers on ${SITE_NAME}`,
			fromPerMonth(plansForGame(game, plans)),
		]),
		title: `${game.name} server hosting`,
	};
}

/** `hourly` (`showsHourly`) says "by the running hour" only where it is sold. */
export function pricingOgCard(
	plans: readonly Plan[] = SELLABLE_PLAN_LIST,
	hourly = showsHourly()
): OgCardModel {
	const count = plans.length;
	return {
		colors: ROOT_OG_COLORS,
		footer: joinParts([
			count ? `${count} plan${count === 1 ? "" : "s"}` : "",
			hourly ? "monthly or by the running hour" : "",
			fromPerMonth(plans),
		]),
		title: "Game server hosting prices",
	};
}
