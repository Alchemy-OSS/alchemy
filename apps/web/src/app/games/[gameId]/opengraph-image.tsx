import { getOfferedGame } from "@alchemy/shared/game-tier";

import { ogCardResponse } from "@/components/seo/og-card";
import { SITE_NAME } from "@/lib/seo/metadata";
import { gameOgCard, rootOgCard } from "@/lib/seo/og";

export const alt = `${SITE_NAME} game server hosting: the game's name and its starting price`;
export const size = { height: 630, width: 1200 };
export const contentType = "image/png";

/**
 * Share card of a game page, in the game's theme colours, with the price of
 * the cheapest plan that can run it. Built for every game in the catalog by
 * the page's `generateStaticParams`.
 */
export default async function GameOpengraphImage({
	params,
}: {
	params: Promise<{ gameId: string }>;
}) {
	const game = getOfferedGame((await params).gameId);
	return ogCardResponse(game ? gameOgCard(game) : rootOgCard());
}
