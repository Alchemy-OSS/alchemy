import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import { formatCents } from "@alchemy/shared/plans";
import type { Metadata } from "next";

import { JsonLd } from "@/components/json-ld";
import { GAME_THEMES } from "@/components/marketing/game-theme";
import { GameCardThemeStyle } from "@/components/marketing/game-theme/theme-style";
import {
	GamesIndex,
	type GamesIndexItem,
} from "@/components/marketing/games-index";
import { DISPLAY_H1, Section } from "@/components/marketing/section";
import { Breadcrumbs } from "@/components/seo/breadcrumbs";
import { SiteFooter } from "@/components/site-footer";
import { GAME_GENRES, gameGenre } from "@/lib/game-genres";
import { loadLivePrices } from "@/lib/live-prices";
import { routes } from "@/lib/routes";
import { breadcrumbNode, type Crumb } from "@/lib/seo/json-ld";
import { pageMetadata } from "@/lib/seo/metadata";
import { gamesSeo, lowestMonthlyCents, plansForGame } from "@/lib/seo/pages";
import { SITE_URL } from "@/lib/site";

export const metadata: Metadata = pageMetadata(gamesSeo());

/** Live prices from the API (see `@/lib/live-prices`). */
export const revalidate = 300;

const CRUMBS = [
	{ label: "Home", path: routes.home },
	{ label: "Games", path: routes.games },
] as const satisfies readonly Crumb[];

const GENRE_LABEL = new Map<string, string>(
	GAME_GENRES.map((genre) => [genre.id, genre.label])
);

function indexItems(): GamesIndexItem[] {
	return [...OFFERED_GAME_LIST]
		.sort((a, b) => a.name.localeCompare(b.name))
		.flatMap((game) => {
			const genre = gameGenre(game.id);
			if (!genre) {
				return [];
			}
			const cents = lowestMonthlyCents(plansForGame(game));
			return [
				{
					fontClass: GAME_THEMES[game.id]?.fontClass ?? "",
					genre,
					id: game.id,
					name: game.name,
					price: cents === null ? null : `From ${formatCents(cents)}/mo`,
					search: [game.name, game.shortName, GENRE_LABEL.get(genre)]
						.join(" ")
						.toLowerCase(),
				},
			];
		});
}

export default async function GamesPage() {
	await loadLivePrices();
	const items = indexItems();
	return (
		<>
			<GameCardThemeStyle />
			<Section className="pt-10 pb-16 sm:pt-14 sm:pb-24">
				<Breadcrumbs className="mb-8" crumbs={CRUMBS} />
				<h1 className={DISPLAY_H1}>Game servers for {items.length} games</h1>
				<p className="mt-5 mb-10 max-w-2xl text-base text-muted-foreground sm:text-lg">
					Each runs on its own machine, with settings that work from the first
					start.
				</p>
				<GamesIndex items={items} />
			</Section>
			<JsonLd
				data={{
					"@context": "https://schema.org",
					...breadcrumbNode(CRUMBS, SITE_URL),
				}}
			/>
			<SiteFooter />
		</>
	);
}
