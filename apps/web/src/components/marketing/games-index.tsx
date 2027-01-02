"use client";

import type { GameId } from "@alchemy/shared/games";
import { searchItems } from "@alchemy/shared/word-search";
import { Button } from "@alchemy/ui/components/button";
import { Input } from "@alchemy/ui/components/input";
import {
	BAR,
	CHIP_MARK,
	SlideChip,
	SlideFrame,
	SlideMark,
} from "@alchemy/ui/components/tab-slide";
import { useTabSlide } from "@alchemy/ui/hooks/use-tab-slide";
import { cn } from "@alchemy/ui/lib/utils";
import { Search } from "lucide-react";
import Link from "next/link";
import { type ChangeEvent, useCallback, useMemo } from "react";

import { GameIcon } from "@/components/game-icon";
import { GAME_GENRES, type GameGenreId } from "@/lib/game-genres";
import { routes } from "@/lib/routes";
import { anyText, oneOf } from "@/lib/url-param";
import { useUrlParam } from "@/lib/use-url-param";

/** One card of the games index, prepared on the server. */
export interface GamesIndexItem {
	/** Class that loads the theme's display face (empty for a plain game). */
	fontClass: string;
	genre: GameGenreId;
	id: GameId;
	name: string;
	/** "From $4.00/mo", or null when no plan on sale runs the game. */
	price: string | null;
	/** Lower-case words the search matches: name, short name, genre. */
	search: string;
}

type GenreFilter = GameGenreId | "all";

/** The search text, kept in the address so Back and reload keep it. */
const readQuery = anyText("");

const GENRES: readonly { id: GenreFilter; label: string }[] = [
	{ id: "all", label: "All" },
	...GAME_GENRES,
];

/** The genre chip lives in the address (`?genre=survival`) for Back and reload. */
const readGenre = oneOf<GenreFilter>(
	GENRES.map((genre) => genre.id),
	"all"
);

const GENRE_LABEL = new Map<GameGenreId, string>(
	GAME_GENRES.map((genre) => [genre.id, genre.label])
);

/**
 * Each card wears its game's colours (`data-game-card` scopes the theme's
 * tokens) and its display face (`.game-display`, styled per theme).
 */
function GameCard({ item }: { item: GamesIndexItem }) {
	return (
		<li
			className={cn(
				item.fontClass,
				"group @container relative flex min-h-36 flex-col justify-between gap-6 rounded-2xl bg-card p-5 text-card-foreground transition-colors hover:bg-[color-mix(in_oklch,var(--card),var(--primary)_10%)]"
			)}
			data-game-card={item.id}
			data-game-theme={item.id}
		>
			<div className="flex items-start justify-between gap-4">
				<GameIcon className="size-12" gameId={item.id} />
				<span className="rounded-full bg-background/60 px-2.5 py-1 text-muted-foreground text-xs">
					{GENRE_LABEL.get(item.genre)}
				</span>
			</div>
			<div className="min-w-0">
				<h2 className="game-display text-balance text-xl leading-tight">
					<Link
						className="outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
						href={routes.game(item.id)}
					>
						{item.name}
					</Link>
				</h2>
				{item.price === null ? null : (
					<p className="mt-1 text-muted-foreground text-sm tabular-nums">
						{item.price}
					</p>
				)}
			</div>
		</li>
	);
}

/** The games index: a search box and genre chips over one grid of cards. */
export function GamesIndex({ items }: { items: readonly GamesIndexItem[] }) {
	const [query, setQuery] = useUrlParam("q", readQuery, "");
	const [genre, setGenre] = useUrlParam<GenreFilter>("genre", readGenre, "all");

	const matching = useMemo(
		() => searchItems(items, query, (item) => item.search),
		[items, query]
	);
	const slide = useTabSlide({ onTab: setGenre, tab: genre });
	const ofGenre = (id: GenreFilter) =>
		id === "all" ? matching : matching.filter((item) => item.genre === id);
	const shown = ofGenre(genre).length;

	const onQuery = useCallback(
		(event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
		[setQuery]
	);
	const onClear = useCallback(() => {
		setQuery("");
		setGenre("all");
	}, [setGenre, setQuery]);

	return (
		<div>
			<div className="flex flex-col gap-3 md:flex-row md:items-center">
				<div className="relative md:w-72 md:shrink-0">
					<Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
					<Input
						aria-label="Search games"
						className="pl-8"
						maxLength={64}
						onChange={onQuery}
						placeholder="Search games"
						type="search"
						value={query}
					/>
				</div>
				{/* One row: on a phone it scrolls sideways instead of wrapping. */}
				<fieldset className="-mx-4 min-w-0 border-0 sm:-mx-6 md:mx-0">
					<legend className="sr-only">Filter by genre</legend>
					<div
						className={cn(
							BAR,
							"flex gap-1 overflow-x-auto px-4 [scrollbar-width:none] sm:px-6 md:flex-wrap md:px-0"
						)}
					>
						{GENRES.map((option) => (
							<SlideChip
								active={genre === option.id}
								key={option.id}
								onSelect={slide.to}
								tab={option.id}
							>
								{option.label}
								<span className="text-muted-foreground tabular-nums">
									{ofGenre(option.id).length}
								</span>
							</SlideChip>
						))}
						<SlideMark className={CHIP_MARK} ref={slide.mark} />
					</div>
				</fieldset>
			</div>

			<p aria-live="polite" className="mt-6 text-muted-foreground text-sm">
				{shown === 1 ? "1 game" : `${shown} games`}
			</p>

			{/* The search, the chips and the count stay on screen above a new list. */}
			<SlideFrame className="mt-3 scroll-mt-40" ref={slide.frame}>
				{GENRES.filter(({ id }) => slide.shows(id)).map(({ id }) => (
					<div data-pane={id} key={id}>
						{ofGenre(id).length ? (
							<ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
								{ofGenre(id).map((item) => (
									<GameCard item={item} key={item.id} />
								))}
							</ul>
						) : (
							<div className="flex flex-col items-center gap-3 rounded-2xl bg-card px-6 py-14 text-center">
								<p className="font-medium">No game matches your search</p>
								<Button onClick={onClear} size="sm" variant="secondary">
									Show all games
								</Button>
							</div>
						)}
					</div>
				))}
			</SlideFrame>
		</div>
	);
}
