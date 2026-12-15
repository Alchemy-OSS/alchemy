import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import { ArrowRight } from "lucide-react";
import Link from "next/link";

import { GameGuides } from "@/components/site/game-guides";
import { GameIcon } from "@/components/site/game-icon";
import { RealmChip } from "@/components/site/realm-chip";
import { SearchField } from "@/components/site/search-field";
import { cn } from "@/lib/cn";
import { type Realm, realmsOf } from "@/lib/realms";
import { SHELL } from "@/lib/site";
import { source } from "@/lib/source";

/** Display type of the main site (apps/web/src/components/marketing/section.tsx). */
const DISPLAY_H1 =
  "font-normal text-[40px] leading-[1.02] tracking-[-0.055em] sm:text-[56px] lg:text-[64px]";
const DISPLAY_H2 =
  "font-[450] text-[32px] leading-[1.04] tracking-[-0.055em] sm:text-[44px] lg:text-[56px]";

/** Pages listed under a realm before the rest folds into one link. */
const REALM_LINKS = 5;

const REALM_LINK =
  "inline-flex rounded-sm text-[15px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:underline";

/** A realm of the docs: its coloured icon, what it covers and its first pages. */
function RealmBlock({ realm }: { realm: Realm }) {
  const links = realm.pages.slice(0, REALM_LINKS);
  const rest = realm.pages.length - links.length;
  return (
    <div>
      <Link
        className="group flex flex-col items-start rounded-sm outline-none"
        href={realm.href}
      >
        <span aria-hidden="true" className="size-10">
          <RealmChip className="rounded-xl [&_svg]:size-5" realm={realm.id}>
            {realm.icon}
          </RealmChip>
        </span>
        <span className="mt-5 font-[450] text-2xl tracking-[-0.04em] underline-offset-4 group-hover:underline group-focus-visible:underline">
          {realm.title}
        </span>
      </Link>
      {/* Two lines tall from sm up, so the lists of a row line up. */}
      <p className="mt-2 text-[15px] text-muted-foreground sm:min-h-[2lh]">
        {realm.description}
      </p>
      <ul className="mt-6 space-y-1.5">
        {links.map((page) => (
          <li key={page.url}>
            <Link className={REALM_LINK} href={page.url}>
              {page.name}
            </Link>
          </li>
        ))}
        {rest > 0 ? (
          <li>
            <Link
              className={cn(REALM_LINK, "text-foreground")}
              href={realm.href}
            >
              {rest} more
            </Link>
          </li>
        ) : null}
      </ul>
    </div>
  );
}

export default function HomePage() {
  const realms = realmsOf(source.getPageTree());
  return (
    <>
      <section className={cn(SHELL, "pt-16 pb-12 sm:pt-24 lg:pt-28 lg:pb-16")}>
        <p className="mb-5 text-muted-foreground text-sm">Documentation</p>
        <h1 className={cn(DISPLAY_H1, "max-w-[15ch]")}>
          Everything you need to run your server.
        </h1>
        <p className="mt-6 max-w-xl text-lg text-muted-foreground leading-snug tracking-[-0.02em] sm:text-xl">
          Guides for each game, the panel, sleep and billing, and an API for
          everything you would rather automate.
        </p>
        <div className="mt-8 flex max-w-xl flex-col items-start gap-3 sm:flex-row sm:items-center">
          <Link
            className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-5 font-medium text-[15px] text-primary-foreground outline-none transition-colors hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            href="/docs/quickstart"
          >
            Quickstart
            <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
          <SearchField />
        </div>
      </section>

      <section className={cn(SHELL, "pb-16 sm:pb-24 lg:pb-28")}>
        <GameGuides
          items={OFFERED_GAME_LIST.map((game) => ({
            card: (
              <li className="flex flex-col rounded-2xl bg-card p-6 sm:p-8">
                <GameIcon className="size-11" gameId={game.id} />
                <h2 className="mt-8 font-[450] text-2xl tracking-[-0.04em] sm:text-[28px]">
                  {game.name}
                </h2>
                <p className="mt-2 flex-1 text-[15px] text-muted-foreground">
                  {game.description}
                </p>
                <p className="mt-6 flex flex-wrap gap-x-5 gap-y-1 font-medium text-[15px]">
                  <Link
                    className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:underline"
                    href={`/docs/games/${game.id}`}
                  >
                    Setup guide
                  </Link>
                  <Link
                    className="rounded-sm text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:underline"
                    href={`/docs/troubleshooting/${game.id}`}
                  >
                    Troubleshooting
                  </Link>
                </p>
              </li>
            ),
            id: game.id,
            search: [game.name, game.shortName, game.id]
              .join(" ")
              .toLowerCase(),
          }))}
        />
      </section>

      <section className={cn(SHELL, "pb-16 sm:pb-24 lg:pb-28")}>
        <h2 className={cn(DISPLAY_H2, "max-w-[17ch]")}>Browse by topic</h2>
        <div className="mt-10 grid gap-x-6 gap-y-14 sm:grid-cols-2 lg:mt-14 lg:grid-cols-4">
          {realms.map((realm) => (
            <RealmBlock key={realm.id} realm={realm} />
          ))}
        </div>
      </section>
    </>
  );
}
