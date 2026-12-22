"use client";

import type { GameId } from "@alchemy/shared/games";
import { searchItems } from "@alchemy/shared/word-search";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo } from "react";

import { GameIcon } from "@/components/game-icon";
import { GameSearchField, NoGameMatch } from "@/components/game-search-field";
import { routes } from "@/lib/routes";
import { anyText } from "@/lib/url-param";
import { useUrlParam } from "@/lib/use-url-param";

/**
 * One tile of the home games grid, as plain text: the page used to send all
 * the tiles ready-made, to show six (#56).
 */
export interface HomeGameItem {
	description: string;
	/** Its cheapest monthly price ("$5"), if any plan runs it. */
	from: string | null;
	id: GameId;
	name: string;
	/** The recommended plan and its memory. */
	plan: string;
	/** How long the first start takes. */
	readyIn: string;
	/** Lower-case words the search matches (lib/game-search.ts). */
	search: string;
}

/** The search text, kept in the address so Back and reload keep it. */
const readQuery = anyText("");

/** Tiles shown before anything is typed; the rest are a search away. */
const FIRST_TILES = 6;

/** One large tile of the games grid: facts on top, name and price below. */
function GameTile({ game }: { game: HomeGameItem }) {
	const facts = [
		["Ready in", game.readyIn],
		["Recommended plan", game.plan],
	] as const;
	return (
		<li className="group relative flex min-h-60 flex-col justify-between gap-10 rounded-2xl bg-card p-6 transition-colors hover:bg-[color-mix(in_oklch,var(--card),var(--foreground)_4%)] sm:min-h-64 sm:p-8">
			<div className="flex items-start justify-between gap-6">
				<GameIcon className="size-14" gameId={game.id} />
				<dl className="grid grid-cols-[auto_auto] gap-x-5 gap-y-1 text-sm">
					{facts.map(([label, value]) => (
						<div className="contents" key={label}>
							<dt className="text-muted-foreground">{label}</dt>
							<dd className="text-right tabular-nums">{value}</dd>
						</div>
					))}
				</dl>
			</div>
			<div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
				<div className="min-w-0">
					<h3 className="font-[450] text-2xl tracking-[-0.04em] sm:text-[28px]">
						<Link
							className="outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
							href={routes.game(game.id)}
						>
							{game.name}
						</Link>
					</h3>
					<p className="mt-1.5 max-w-md text-muted-foreground">
						{game.description}
					</p>
				</div>
				<div className="flex shrink-0 flex-row-reverse items-center justify-between gap-2 text-muted-foreground text-sm tabular-nums sm:flex-col sm:items-end">
					<ArrowUpRight className="size-5 opacity-0 transition-opacity group-hover:opacity-100" />
					{game.from === null ? null : (
						<p>
							From <span className="text-foreground">{game.from}</span>
							/mo
						</p>
					)}
				</div>
			</div>
		</li>
	);
}

/**
 * The games section of the home page: a search box over the large tiles.
 * With nothing typed it shows the first few and a link to every game; a
 * search shows every match.
 */
export function HomeGames({ items }: { items: readonly HomeGameItem[] }) {
	const [query, setQuery] = useUrlParam("q", readQuery, "");
	const searching = query.trim() !== "";
	const matches = useMemo(
		() => searchItems(items, query, (item) => item.search),
		[items, query]
	);
	const shown = searching ? matches : matches.slice(0, FIRST_TILES);
	const clear = useCallback(() => setQuery(""), [setQuery]);

	return (
		<div>
			<div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<GameSearchField
					className="sm:w-72"
					count={matches.length}
					onChange={setQuery}
					value={query}
				/>
				<Link
					className="inline-flex items-center gap-1.5 text-sm underline-offset-4 outline-none hover:underline focus-visible:underline"
					href={routes.games}
				>
					All {items.length} games
					<ArrowRight aria-hidden className="size-4" />
				</Link>
			</div>
			{shown.length ? (
				<ul className="grid gap-5 lg:grid-cols-2">
					{shown.map((item) => (
						<GameTile game={item} key={item.id} />
					))}
				</ul>
			) : (
				<NoGameMatch className="rounded-2xl py-14" onClear={clear} />
			)}
		</div>
	);
}
