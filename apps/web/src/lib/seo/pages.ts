import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import type { GameDefinition } from "@alchemy/shared/games";
import { TAGLINE } from "@alchemy/shared/github";
import {
	formatCents,
	type Plan,
	planSupportsGame,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";

import { shortGameNamesSentence } from "@/lib/copy";
import { showsHourly } from "@/lib/plans-view";
import { routes } from "@/lib/routes";

import {
	DESCRIPTION_MAX,
	fitText,
	type PageSeo,
	SITE_NAME,
	TITLE_MAX,
	TITLE_SUFFIX,
	withSuffix,
} from "./metadata";

/**
 * Titles and descriptions of the public pages, written for the searches
 * people make ("minecraft server hosting", "game server hosting"). Every
 * price comes from the plan table at runtime; every game fact from the game
 * catalog, so a new game or a new price needs no change here.
 */

/** Plans on sale that can run the game, cheapest first. */
export function plansForGame(
	game: GameDefinition,
	plans: readonly Plan[] = SELLABLE_PLAN_LIST
): Plan[] {
	return plans
		.filter((plan) => planSupportsGame(plan, game))
		.toSorted((a, b) => a.priceMonthlyCents - b.priceMonthlyCents);
}

/** Lowest monthly price in cents of the given plans, or null when there are none. */
export function lowestMonthlyCents(plans: readonly Plan[]): number | null {
	return plans.length
		? Math.min(...plans.map((plan) => plan.priceMonthlyCents))
		: null;
}

/** "from $X/mo" of the cheapest plan, or "" when no plan is on sale. */
function fromPrice(plans: readonly Plan[]): string {
	const cents = lowestMonthlyCents(plans);
	return cents === null ? "" : ` from ${formatCents(cents)}/mo`;
}

/** The game name as a title leads with it ("Minecraft: Java Edition"). */
function gameTitle(game: GameDefinition): string {
	return fitText(
		[
			`${game.name} Server Hosting${TITLE_SUFFIX}`,
			`${game.shortName} Server Hosting${TITLE_SUFFIX}`,
			`${game.shortName} Server Hosting`,
		],
		TITLE_MAX
	);
}

export function gameSeo(
	game: GameDefinition,
	plans: readonly Plan[] = SELLABLE_PLAN_LIST
): PageSeo {
	const from = fromPrice(plansForGame(game, plans));
	return {
		description: fitText(
			[
				`${game.name} server hosting${from} on a machine of your own. ${game.description}`,
				`${game.shortName} server hosting${from} on a machine of your own. ${game.description}`,
				`${game.name} server hosting${from} on a machine of your own. It sleeps when nobody plays and keeps your world.`,
				`${game.shortName} server hosting${from} on a machine of your own. It sleeps when nobody plays.`,
			],
			DESCRIPTION_MAX
		),
		ownImage: true,
		path: routes.game(game.id),
		title: gameTitle(game),
	};
}

export function homeSeo(
	plans: readonly Plan[] = SELLABLE_PLAN_LIST,
	games: readonly GameDefinition[] = OFFERED_GAME_LIST
): PageSeo {
	const from = fromPrice(plans);
	const price = from ? ` Plans${from}.` : "";
	return {
		description: fitText(
			[
				`Open-source game server hosting for ${shortGameNamesSentence(games)}. Each server gets its own machine and sleeps when nobody plays.${price}`,
				`Open-source game server hosting for ${games.length} games. Each server gets its own machine and sleeps when nobody plays.${price}`,
			],
			DESCRIPTION_MAX
		),
		path: routes.home,
		// The tab title says the headline, word for word.
		title: withSuffix(TAGLINE),
	};
}

/**
 * `hourly` (`showsHourly`) adds "or pay by the running hour", only where
 * the platform bills by the hour.
 */
export function pricingSeo(
	plans: readonly Plan[] = SELLABLE_PLAN_LIST,
	games: readonly GameDefinition[] = OFFERED_GAME_LIST,
	hourly = showsHourly()
): PageSeo {
	const cents = lowestMonthlyCents(plans);
	const lead =
		cents === null
			? "Game Server Hosting Prices"
			: `Game Server Hosting Prices from ${formatCents(cents)}/mo`;
	const flat =
		cents === null
			? "Flat monthly plans"
			: `Flat monthly plans from ${formatCents(cents)}`;
	const monthly = hourly ? `${flat} or pay by the running hour` : flat;
	return {
		description: fitText(
			[
				`${monthly}. One machine per server for ${shortGameNamesSentence(games)}. Prices in USD, no contract.`,
				`${monthly}. One machine per server for ${games.length} games. Prices in USD, no contract.`,
			],
			DESCRIPTION_MAX
		),
		ownImage: true,
		path: routes.pricing,
		title: withSuffix(lead),
	};
}

/** The games index: every game with search and a genre filter. */
export function gamesSeo(
	plans: readonly Plan[] = SELLABLE_PLAN_LIST,
	games: readonly GameDefinition[] = OFFERED_GAME_LIST
): PageSeo {
	const cents = lowestMonthlyCents(plans);
	const price = cents === null ? "" : ` from ${formatCents(cents)}/mo`;
	return {
		description: fitText(
			[
				`Dedicated servers for ${games.length} games${price}: ${shortGameNamesSentence(games)}. Search by name or filter by genre.`,
				`Dedicated servers for ${games.length} games${price}. Search by name or filter by genre, each server on its own machine.`,
			],
			DESCRIPTION_MAX
		),
		path: routes.games,
		title: withSuffix(`Game Server Hosting for ${games.length} Games`),
	};
}

export const SUPPORT_SEO: PageSeo = {
	description: `Get help with your ${SITE_NAME} game server: contact support, check platform status and fix common problems.`,
	path: routes.support,
	title: withSuffix("Game Server Support and Help"),
};

export const BRAND_SEO: PageSeo = {
	description: `Download the ${SITE_NAME} logo, mark and app icons as SVG and PNG, with the colours, the typeface and the rules for using them.`,
	path: routes.brand,
	title: withSuffix("Brand Kit: Logo and Icon Downloads"),
};

export const STATUS_SEO: PageSeo = {
	description: `Live status of the ${SITE_NAME} website, server creation and wake on connect.`,
	path: routes.platformStatus,
	title: withSuffix("Platform Status"),
};

export function legalSeo(doc: {
	path: string;
	summary: string;
	title: string;
}): PageSeo {
	return {
		description: fitText([doc.summary], DESCRIPTION_MAX),
		path: doc.path,
		title: withSuffix(doc.title),
	};
}
