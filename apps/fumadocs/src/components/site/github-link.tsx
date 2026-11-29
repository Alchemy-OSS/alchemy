"use client";

import { formatStarCount, GITHUB_URL } from "@alchemy/shared/github";
import { Star } from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";

import { cn } from "@/lib/cn";

/*
 * The link to the public repository with its star count, the same one as the
 * main site (apps/web/src/components/github-link.tsx). Keep the two in step.
 *
 * The docs header is mounted by the docs layout, which passes it no props, so
 * the count travels in a context that the root layout fills on the server.
 */

const FOCUS_RING =
  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const GithubStarsContext = createContext<number | null>(null);

/** Hands the star count, null when unknown, to the header below it. */
export function GithubStarsProvider({
  stars,
  children,
}: {
  stars: number | null;
  children: ReactNode;
}) {
  return <GithubStarsContext value={stars}>{children}</GithubStarsContext>;
}

/** The GitHub mark. lucide-react ships no brand icons. */
export function GithubMark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="currentColor"
      viewBox="0 0 24 24"
    >
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.27-.01-1.17-.02-2.12-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.18-3.09-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.16 1.18a10.9 10.9 0 0 1 5.76 0c2.19-1.49 3.15-1.18 3.15-1.18.63 1.58.24 2.75.12 3.04.74.81 1.18 1.83 1.18 3.09 0 4.42-2.69 5.39-5.26 5.68.41.36.78 1.06.78 2.14 0 1.55-.01 2.79-.01 3.17 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

/** What a screen reader says for the link. */
function githubLabel(stars: number | null): string {
  if (stars === null) {
    return "Alchemy on GitHub";
  }
  return `Alchemy on GitHub, ${stars} ${stars === 1 ? "star" : "stars"}`;
}

/**
 * The star and its number. Without a count (GitHub did not answer) or with
 * none yet, it invites the first one instead of showing a zero.
 */
export function StarCount() {
  const stars = useContext(GithubStarsContext);
  return (
    <span className="inline-flex items-center gap-1 tabular-nums">
      <Star
        aria-hidden="true"
        className="size-3.5 transition-colors duration-200 group-hover:fill-amber-400 group-hover:text-amber-400"
      />
      {stars ? formatStarCount(stars) : "Star"}
    </span>
  );
}

/** The header pill: GitHub mark, star, count. Opens the repository. */
export function GithubLink({ className }: { className?: string }) {
  const stars = useContext(GithubStarsContext);
  return (
    <a
      aria-label={githubLabel(stars)}
      className={cn(
        "group inline-flex h-8 shrink-0 items-center gap-2 rounded-full border px-3 font-medium text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
        FOCUS_RING,
        className,
      )}
      href={GITHUB_URL}
      rel="noopener"
      target="_blank"
    >
      <GithubMark className="size-4 text-foreground" />
      <StarCount />
    </a>
  );
}
