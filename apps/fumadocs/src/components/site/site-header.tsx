"use client";

import { GAME_GROUPS } from "@alchemy/shared/game-groups";
import { GITHUB_URL } from "@alchemy/shared/github";
import { useSearchContext } from "fumadocs-ui/contexts/search";
import { ThemeSwitch } from "fumadocs-ui/layouts/shared/slots/theme-switch";
import { ArrowRight, ChevronDown, Search } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { cn } from "@/lib/cn";
import { docsRoute } from "@/lib/shared";
import { BAR_SHELL, SITE_URL, siteHref, sitePaths } from "@/lib/site";

import { GameIcon } from "./game-icon";
import { GithubLink, GithubMark, StarCount } from "./github-link";
import { Logo } from "./logo";

/*
 * The header of the main site (apps/web/src/components/header.tsx), rebuilt
 * for the docs host: same height, type, spacing and menus. Links to the app
 * are absolute, and the docs get a search field. Keep the two in step.
 */

const FOCUS_RING =
  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const NAV_LINK = `rounded-md px-3 py-1.5 text-muted-foreground text-sm transition-colors hover:text-foreground aria-expanded:text-foreground ${FOCUS_RING}`;

const MENU_LINK =
  "inline-flex items-center gap-2.5 rounded-sm text-xl tracking-[-0.03em] outline-none transition-colors hover:text-muted-foreground focus-visible:underline";

const MOBILE_LINK = `rounded-md px-2 py-2 text-muted-foreground text-sm hover:text-foreground aria-[current=page]:text-foreground ${FOCUS_RING}`;

export const ICON_BUTTON = `inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [&_svg]:size-4 ${FOCUS_RING}`;

const GHOST_BUTTON = `inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-transparent px-3 font-medium text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground ${FOCUS_RING}`;

const PRIMARY_BUTTON = `inline-flex shrink-0 items-center justify-center whitespace-nowrap border border-transparent bg-primary bg-clip-padding font-medium text-primary-foreground transition-colors hover:bg-primary/90 ${FOCUS_RING}`;

/** Docs pages of the product menu, the same lists as the main site. */
const PANEL_LINKS = [
  ["Live console", "/docs/panel/console"],
  ["File manager", "/docs/panel/files"],
  ["Mods and plugins", "/docs/panel/mods"],
  ["Backups", "/docs/panel/backups"],
  ["Schedules", "/docs/panel/schedules"],
  ["Ask Alchemy", "/docs/panel/ai-assistant"],
] as const;

const PLATFORM_LINKS = [
  ["Hibernation", "/docs/hibernation"],
  ["Regions", "/docs/regions"],
  ["Static IP", "/docs/static-ip"],
  ["Billing", "/docs/billing"],
  ["API", "/docs/api"],
] as const;

/**
 * Open state of a panel under the header. It closes on Escape, on a press
 * outside `ref`, and after a link has navigated.
 */
export function usePanel(ref: RefObject<HTMLElement | null>) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((value) => !value), []);

  useEffect(() => {
    if (pathname) {
      setOpen(false);
    }
  }, [pathname]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    const onPress = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPress);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPress);
    };
  }, [open, ref]);

  return { open, toggle };
}

function MenuColumn({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div>
      <p className="mb-3 text-muted-foreground text-sm">{title}</p>
      <ul className="space-y-1.5">{children}</ul>
    </div>
  );
}

function DocsMenuLinks({
  links,
}: {
  links: readonly (readonly [string, string])[];
}) {
  return links.map(([label, path]) => (
    <li key={path}>
      <Link className={MENU_LINK} href={path}>
        {label}
      </Link>
    </li>
  ));
}

/** What the open "Product" panel holds: the games, then the docs pages. */
function ProductPanel() {
  return (
    <div className={BAR_SHELL}>
      {/* Same layout as the main site menu: every game on one page, game sections, then the docs pages. */}
      {SITE_URL ? (
        <a
          className="mt-6 inline-flex items-center gap-1.5 rounded-sm text-sm underline-offset-4 outline-none transition-colors hover:underline focus-visible:underline"
          href={siteHref(sitePaths.games) ?? undefined}
        >
          All games
          <ArrowRight aria-hidden="true" className="size-3.5" />
        </a>
      ) : null}
      <div className="grid grid-cols-3 gap-x-8 gap-y-8 pt-6 pb-10 xl:grid-cols-[repeat(5,auto)] xl:justify-start xl:gap-x-12">
        {SITE_URL
          ? GAME_GROUPS.map((group) => (
              <MenuColumn key={group.id} title={group.title}>
                {group.games.map((game) => (
                  <li key={game.id}>
                    <a
                      className={MENU_LINK}
                      href={siteHref(sitePaths.game(game.id)) ?? undefined}
                    >
                      <GameIcon className="size-5" gameId={game.id} />
                      {game.name}
                    </a>
                  </li>
                ))}
              </MenuColumn>
            ))
          : null}
        <MenuColumn title="Server panel">
          <DocsMenuLinks links={PANEL_LINKS} />
        </MenuColumn>
        <MenuColumn title="Platform">
          <DocsMenuLinks links={PLATFORM_LINKS} />
        </MenuColumn>
      </div>
    </div>
  );
}

/**
 * "Product" in the main nav: a full-width panel under the header. Its links
 * are only built when it opens, so they do not weigh down every page.
 */
function ProductMenu() {
  const ref = useRef<HTMLDivElement>(null);
  const { open, toggle } = usePanel(ref);

  return (
    <div ref={ref}>
      <button
        aria-controls="product-menu"
        aria-expanded={open}
        className={cn(NAV_LINK, "flex items-center gap-1")}
        onClick={toggle}
        type="button"
      >
        Product
        <ChevronDown
          className={cn(
            "size-3 opacity-60 transition-transform duration-200",
            open && "rotate-180",
          )}
        />
      </button>
      <div
        className="absolute inset-x-0 top-full max-h-[calc(100dvh-3.5rem)] overflow-y-auto overscroll-contain border-b bg-background motion-safe:animate-fd-fade-in"
        hidden={!open}
        id="product-menu"
      >
        {open ? <ProductPanel /> : null}
      </div>
    </div>
  );
}

/**
 * Opens the docs search: a field from lg up, an icon between md and lg.
 * Phones search from the bottom bar (mobile-bar.tsx).
 */
function SearchButton() {
  const { enabled, hotKey, setOpenSearch } = useSearchContext();
  const open = useCallback(() => setOpenSearch(true), [setOpenSearch]);
  if (!enabled) {
    return null;
  }
  return (
    <>
      <button
        className={cn(
          "hidden h-8 w-56 items-center gap-2 rounded-full bg-input/60 px-3 text-[13px] text-muted-foreground transition-colors hover:bg-input hover:text-foreground lg:flex xl:w-64 dark:bg-input dark:hover:bg-input/75",
          FOCUS_RING,
        )}
        data-search-full=""
        onClick={open}
        type="button"
      >
        <Search aria-hidden="true" className="size-3.5" />
        <span className="flex-1 text-left">Search the docs</span>
        <span className="flex items-center gap-0.5 text-xs">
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
      <button
        aria-label="Search the docs"
        className={cn(ICON_BUTTON, "hidden md:inline-flex lg:hidden")}
        data-search=""
        onClick={open}
        type="button"
      >
        <Search aria-hidden="true" />
      </button>
    </>
  );
}

/** Sun in light, moon in dark: the icon button of the main site. */
export function ThemeButton() {
  return (
    <ThemeSwitch
      className={cn(
        ICON_BUTTON,
        "relative border-transparent p-0 [&>svg:first-child]:dark:hidden [&>svg:last-child]:hidden dark:[&>svg:last-child]:block [&>svg]:absolute [&>svg]:size-4 [&>svg]:rounded-none [&>svg]:bg-transparent [&>svg]:fill-none [&>svg]:p-0 [&>svg]:text-current",
      )}
      mode="light-dark"
    />
  );
}

/** Links to the app, shared by the bottom bar menu and the docs drawer. */
export function SiteLinks({ className }: { className?: string }) {
  const pathname = usePathname();
  const docsActive =
    pathname === docsRoute || pathname.startsWith(`${docsRoute}/`);
  return (
    <nav
      aria-label="Site"
      className={cn("flex flex-col gap-1 text-left", className)}
    >
      {SITE_URL ? (
        <>
          <a
            className={MOBILE_LINK}
            href={siteHref(sitePaths.games) ?? undefined}
          >
            All games
          </a>
          {GAME_GROUPS.map((group) => (
            <section aria-label={group.title} key={group.id}>
              <p className="px-2 pt-2 pb-1 text-[13px] text-muted-foreground">
                {group.title}
              </p>
              {group.games.map((game) => (
                <a
                  className={cn(MOBILE_LINK, "flex items-center gap-3")}
                  href={siteHref(sitePaths.game(game.id)) ?? undefined}
                  key={game.id}
                >
                  <GameIcon className="size-5" gameId={game.id} />
                  {game.name}
                </a>
              ))}
            </section>
          ))}
          <div className="my-2 border-t" />
          <a
            className={MOBILE_LINK}
            href={siteHref(sitePaths.pricing) ?? undefined}
          >
            Pricing
          </a>
        </>
      ) : null}
      <Link
        aria-current={docsActive ? "page" : undefined}
        className={MOBILE_LINK}
        href={docsRoute}
      >
        Docs
      </Link>
      <a
        className={cn(MOBILE_LINK, "group flex items-center gap-3")}
        href={GITHUB_URL}
        rel="noopener"
        target="_blank"
      >
        <GithubMark className="size-5 text-foreground" />
        <span className="flex-1">GitHub</span>
        <StarCount />
      </a>
      {SITE_URL ? (
        <a
          className={cn(PRIMARY_BUTTON, "mt-3 h-9 rounded-md px-3.5 text-sm")}
          href={siteHref(sitePaths.deploy) ?? undefined}
        >
          Deploy a server
        </a>
      ) : null}
    </nav>
  );
}

/**
 * The site header. On phones its menu and search live in the bottom bar
 * (mobile-bar.tsx), as on the main site.
 */
export function SiteHeader() {
  const pathname = usePathname();
  const docsActive =
    pathname === docsRoute || pathname.startsWith(`${docsRoute}/`);

  return (
    <header className="sticky top-0 z-40 bg-background/80 backdrop-blur-md">
      <div
        className={cn(
          BAR_SHELL,
          "flex h-14 items-center justify-between gap-4",
        )}
      >
        <div className="flex items-center gap-5">
          <a
            aria-label="Alchemy home"
            className={cn("rounded-md", FOCUS_RING)}
            href={siteHref(sitePaths.home) ?? "/"}
          >
            <Logo />
          </a>
          <nav aria-label="Main" className="hidden items-center md:flex">
            <ProductMenu />
            {SITE_URL ? (
              <a
                className={NAV_LINK}
                href={siteHref(sitePaths.pricing) ?? undefined}
              >
                Pricing
              </a>
            ) : null}
            <Link
              aria-current={docsActive ? "page" : undefined}
              className={cn(NAV_LINK, "text-foreground")}
              href="/"
            >
              Docs
            </Link>
          </nav>
        </div>
        <div className="flex items-center gap-2">
          <SearchButton />
          <GithubLink className="hidden sm:inline-flex" />
          <ThemeButton />
          {SITE_URL ? (
            <>
              <a
                className={GHOST_BUTTON}
                href={siteHref(sitePaths.login) ?? undefined}
              >
                Sign in
              </a>
              <a
                className={cn(
                  PRIMARY_BUTTON,
                  "hidden h-8 rounded-full px-3.5 text-[13px] sm:inline-flex",
                )}
                href={siteHref(sitePaths.deploy) ?? undefined}
              >
                Deploy
              </a>
            </>
          ) : null}
        </div>
      </div>
    </header>
  );
}
