"use client";

import { useSearchContext } from "fumadocs-ui/contexts/search";
import { Search } from "lucide-react";
import { useCallback } from "react";

import { cn } from "@/lib/cn";

/** The large search field of the docs landing page. It opens the search dialog. */
export function SearchField({ className }: { className?: string }) {
  const { enabled, hotKey, setOpenSearch } = useSearchContext();
  const open = useCallback(() => setOpenSearch(true), [setOpenSearch]);
  if (!enabled) {
    return null;
  }
  return (
    <button
      className={cn(
        "flex h-11 w-full items-center gap-3 rounded-full bg-input/60 px-4 text-[15px] text-muted-foreground outline-none transition-colors hover:bg-input hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:bg-input dark:hover:bg-input/75",
        className,
      )}
      onClick={open}
      type="button"
    >
      <Search aria-hidden="true" className="size-4" />
      <span className="flex-1 text-left">Search the docs</span>
      <span className="hidden items-center gap-0.5 text-[13px] sm:flex">
        {hotKey.map((key, index) => (
          <kbd
            className="font-sans"
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list of two keys
            key={index}
          >
            {key.display}
          </kbd>
        ))}
      </span>
    </button>
  );
}
