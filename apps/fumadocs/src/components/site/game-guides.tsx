"use client";

import { searchItems } from "@alchemy/shared/word-search";
import { ArrowRight, Search } from "lucide-react";
import Link from "next/link";
import {
  type ChangeEvent,
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useMemo,
  useState,
} from "react";

/** One game card of the docs landing page, rendered on the server. */
export interface GameGuideItem {
  /** The card itself, an `<li>`. */
  card: ReactNode;
  id: string;
  /** Words the search matches (name first): name, short name, id. */
  search: string;
}

/** Cards shown before anything is typed; the rest are a search away. */
const FIRST_CARDS = 8;

/**
 * The game guides of the docs landing page behind a search box, as on the
 * main site: the first few with nothing typed, every match while searching.
 */
export function GameGuides({ items }: { items: readonly GameGuideItem[] }) {
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  const matches = useMemo(
    () => searchItems(items, query, (item) => item.search),
    [items, query],
  );
  const shown = searching ? matches : matches.slice(0, FIRST_CARDS);
  const onInput = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
    [],
  );
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
    }
  }, []);
  const clear = useCallback(() => setQuery(""), []);

  return (
    <div>
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative sm:w-72">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            aria-label="Search games"
            autoComplete="off"
            className="h-11 w-full rounded-full bg-input/60 pr-4 pl-10 text-[15px] outline-none transition-colors placeholder:text-muted-foreground hover:bg-input focus-visible:ring-2 focus-visible:ring-ring dark:bg-input dark:hover:bg-input/75"
            enterKeyHint="search"
            maxLength={64}
            onChange={onInput}
            onKeyDown={onKeyDown}
            placeholder="Search games"
            type="search"
            value={query}
          />
          <p aria-live="polite" className="sr-only">
            {searching
              ? `${matches.length} ${matches.length === 1 ? "game" : "games"}`
              : ""}
          </p>
        </div>
        <Link
          className="inline-flex items-center gap-1.5 rounded-sm font-medium text-[15px] underline-offset-4 outline-none hover:underline focus-visible:underline"
          href="/docs/games"
        >
          All {items.length} game guides
          <ArrowRight aria-hidden="true" className="size-4" />
        </Link>
      </div>
      {shown.length ? (
        <ul className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          {shown.map((item) => (
            <Fragment key={item.id}>{item.card}</Fragment>
          ))}
        </ul>
      ) : (
        <div className="flex flex-col items-center gap-3 rounded-2xl bg-card px-6 py-14 text-center">
          <p className="font-medium">No game matches your search</p>
          <button
            className="inline-flex h-9 items-center rounded-full bg-secondary px-4 font-medium text-secondary-foreground text-sm outline-none transition-colors hover:bg-secondary/80 focus-visible:ring-2 focus-visible:ring-ring"
            onClick={clear}
            type="button"
          >
            Show all games
          </button>
        </div>
      )}
    </div>
  );
}
