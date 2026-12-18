"use client";

import { searchItems } from "@alchemy/shared/word-search";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { Fragment, type ReactNode, useCallback, useMemo } from "react";

import { GameSearchField, NoGameMatch } from "@/components/game-search-field";
import { routes } from "@/lib/routes";
import { anyText } from "@/lib/url-param";
import { useUrlParam } from "@/lib/use-url-param";

/** One tile of the home games grid, rendered on the server. */
export interface HomeGameItem {
	id: string;
	/** Lower-case words the search matches (lib/game-search.ts). */
	search: string;
	/** The tile itself, an `<li>`. */
	tile: ReactNode;
}

/** The search text, kept in the address so Back and reload keep it. */
const readQuery = anyText("");

/** Tiles shown before anything is typed; the rest are a search away. */
const FIRST_TILES = 6;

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
						<Fragment key={item.id}>{item.tile}</Fragment>
					))}
				</ul>
			) : (
				<NoGameMatch className="rounded-2xl py-14" onClear={clear} />
			)}
		</div>
	);
}
