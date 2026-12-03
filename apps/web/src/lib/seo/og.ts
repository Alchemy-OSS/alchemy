import { HOSTED_GAME_LIST } from "@alchemy/shared/game-templates";
import { type GameDefinition, type GameId } from "@alchemy/shared/games";
import { TAGLINE } from "@alchemy/shared/github";
import {
	formatCents,
	type Plan,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";

import { shortGameNamesLine } from "@/lib/copy";

import { SITE_NAME } from "./metadata";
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
 * Dark-mode colours of each game page theme, copied from
 * `components/marketing/game-theme/game-theme.css` and the per-game files in
 * its `themes/` folder (`--background`, `--foreground`, `--primary`,
 * `--muted-foreground` under
 * `html.dark:has([data-game-theme="<id>"])`). CSS cannot be read by the image
 * renderer, so the values live here too; a test fails when the two drift. A
 * game without a theme uses the root colours.
 */
export const GAME_OG_COLORS: Partial<Record<GameId, OgColors>> = {
	cs2: {
		accent: "#f0a934",
		background: "#0a111c",
		foreground: "#e7ecf3",
		muted: "#95a2b7",
	},
	gmod: {
		accent: "#4aa8ff",
		background: "#071224",
		foreground: "#e6f0fb",
		muted: "#93a8c2",
	},
	l4d2: {
		accent: "#a6d92c",
		background: "#0b100b",
		foreground: "#e6ecd6",
		muted: "#9fae8c",
	},
	"minecraft-bedrock": {
		accent: "#48d2ca",
		background: "#07161a",
		foreground: "#dff1f1",
		muted: "#93b3b5",
	},
	"minecraft-java": {
		accent: "#77c247",
		background: "#0d120b",
		foreground: "#e8efdd",
		muted: "#a3b092",
	},
	palworld: {
		accent: "#4fd2c4",
		background: "#0a181c",
		foreground: "#e9f4f1",
		muted: "#98b6b5",
	},
	"project-zomboid": {
		accent: "#7dbcb3",
		background: "#101417",
		foreground: "#ebe6da",
		muted: "#a9a596",
	},
	rust: {
		accent: "#e0603a",
		background: "#15120f",
		foreground: "#efe6d8",
		muted: "#b3a797",
	},
	satisfactory: {
		accent: "#ff8a2b",
		background: "#0a1416",
		foreground: "#e2eeea",
		muted: "#98afaa",
	},
	terraria: {
		accent: "#f0a13a",
		background: "#0a0f1d",
		foreground: "#e6ecf6",
		muted: "#9eabc1",
	},
	tf2: {
		accent: "#cf6a32",
		background: "#27221f",
		foreground: "#efe2c6",
		muted: "#b5a58a",
	},
	valheim: {
		accent: "#e0aa3e",
		background: "#0b161f",
		foreground: "#e6edf0",
		muted: "#93a8b5",
	},
};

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
	games: readonly GameDefinition[] = HOSTED_GAME_LIST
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

export function pricingOgCard(
	plans: readonly Plan[] = SELLABLE_PLAN_LIST
): OgCardModel {
	const count = plans.length;
	return {
		colors: ROOT_OG_COLORS,
		footer: joinParts([
			count ? `${count} plan${count === 1 ? "" : "s"}` : "",
			"monthly or by the running hour",
			fromPerMonth(plans),
		]),
		title: "Game server hosting prices",
	};
}
