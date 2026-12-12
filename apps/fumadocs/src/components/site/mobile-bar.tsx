"use client";

import { useSearchContext } from "fumadocs-ui/contexts/search";
import { BookOpen, Menu, Plus, Search, Tag, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useCallback, useRef } from "react";

import { docsRoute } from "@/lib/shared";
import { SITE_URL, siteHref, sitePaths } from "@/lib/site";

import { SiteLinks, usePanel } from "./site-header";

/*
 * The phone bottom bar of the docs, the same bar as the main site
 * (apps/web/src/components/mobile-bar.tsx): no fill and no border, a fade
 * into the page colour behind the icons as on jiaweing.com, and the main
 * button raised in the centre. Below `md` it takes over the header's search
 * and menu buttons. Keep the two bars in step.
 */

/** One place in the bar: 56px high. */
export const BAR_ITEM =
  "relative flex h-14 w-full flex-col items-center justify-center gap-0.5 rounded-md text-[11px] text-muted-foreground leading-4 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-expanded:text-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground";

/** Width of the centre place that holds the main button. */
const MAIN_SLOT = "4.5rem";

/**
 * The fade the bar rests on, the same as the main site's: the page colour is
 * solid behind the icons and labels (64px plus the phone's safe area), so text
 * scrolling under the bar never shows through them, and fades out over the
 * 76px above. It needs no theme lookup: the page colour comes from the theme's
 * own variable.
 */
function BarFade() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-39 select-none md:hidden print:hidden"
      style={{
        background:
          "linear-gradient(to top, var(--color-fd-background) calc(64px + env(safe-area-inset-bottom)), transparent)",
        height: "calc(140px + env(safe-area-inset-bottom))",
      }}
    />
  );
}

/** Icon and label of one place; the current page in full colour. */
export function BarItemBody({
  active = false,
  icon: Icon,
  label,
}: {
  active?: boolean;
  icon: typeof Menu;
  label: string;
}) {
  return (
    <>
      <span className="flex h-7 w-12 items-center justify-center">
        <Icon aria-hidden className="size-5" strokeWidth={active ? 2 : 1.75} />
      </span>
      <span>{label}</span>
    </>
  );
}

/** The raised filled circle in the middle, as the Home button on jiaweing.com. */
function MainButton({ href }: { href: string }) {
  return (
    <a
      aria-label="Deploy a server"
      className="absolute top-0 left-1/2 flex size-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-fd-foreground text-fd-background shadow-lg outline-none transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-fd-ring focus-visible:ring-offset-2 focus-visible:ring-offset-fd-background active:scale-95"
      href={href}
    >
      <Plus aria-hidden className="size-6" strokeWidth={2} />
    </a>
  );
}

function SearchItem() {
  const { enabled, setOpenSearch } = useSearchContext();
  const open = useCallback(() => setOpenSearch(true), [setOpenSearch]);
  return (
    <button
      aria-haspopup="dialog"
      className={BAR_ITEM}
      disabled={!enabled}
      onClick={open}
      type="button"
    >
      <BarItemBody icon={Search} label="Search" />
    </button>
  );
}

/**
 * "Menu" on pages without a docs sidebar: the site links in a sheet that
 * opens over the bar, as the "More" sheet of the main site. Docs pages pass
 * the trigger of their sidebar instead.
 */
function SiteMenuItem() {
  const ref = useRef<HTMLDivElement>(null);
  const { open, toggle } = usePanel(ref);
  return (
    <>
      <button
        aria-controls="bar-site-menu"
        aria-expanded={open}
        aria-haspopup="dialog"
        className={BAR_ITEM}
        onClick={toggle}
        type="button"
      >
        <BarItemBody icon={Menu} label="Menu" />
      </button>
      <div
        aria-hidden="true"
        className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs motion-safe:animate-fd-fade-in"
        hidden={!open}
      />
      <div
        aria-label="Menu"
        className="fixed inset-x-2 bottom-[calc(0.5rem+env(safe-area-inset-bottom))] z-50 flex max-h-[50dvh] flex-col overflow-hidden rounded-xl border bg-fd-background pb-4 shadow-lg motion-safe:animate-fd-fade-in md:inset-x-3 md:bottom-[calc(0.75rem+env(safe-area-inset-bottom))]"
        hidden={!open}
        id="bar-site-menu"
        ref={ref}
        role="dialog"
      >
        <div className="flex shrink-0 items-center justify-between px-4 pt-3">
          <p className="font-medium text-[15px]">Menu</p>
          <button
            aria-label="Close menu"
            className="inline-flex size-9 items-center justify-center rounded-full text-fd-muted-foreground outline-none transition-colors hover:bg-fd-accent hover:text-fd-foreground focus-visible:ring-2 focus-visible:ring-fd-ring"
            onClick={toggle}
            type="button"
          >
            <X aria-hidden className="size-4" />
          </button>
        </div>
        <SiteLinks className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1" />
      </div>
    </>
  );
}

export function MobileBar({ menu }: { menu?: ReactNode }) {
  const pathname = usePathname();
  const docsActive =
    pathname === "/" ||
    pathname === docsRoute ||
    pathname.startsWith(`${docsRoute}/`);
  const deploy = siteHref(sitePaths.deploy);
  const pricing = siteHref(sitePaths.pricing);

  // Two places on each side of the main button, so it sits in the exact
  // centre. Without the main site there is no deploy button and the places
  // share the bar evenly.
  const side = deploy
    ? { width: `calc((100% - ${MAIN_SLOT}) / 4)` }
    : undefined;
  const place = deploy ? undefined : "flex-1";

  return (
    <>
      <BarFade />
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-40 pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
        data-mobile-bar=""
      >
        <ul className="mx-auto flex max-w-md px-1">
          <li className={place} style={side}>
            <Link
              aria-current={docsActive ? "page" : undefined}
              className={BAR_ITEM}
              href="/"
            >
              <BarItemBody active={docsActive} icon={BookOpen} label="Docs" />
            </Link>
          </li>
          <li className={place} style={side}>
            <SearchItem />
          </li>
          {deploy ? (
            <li className="relative shrink-0" style={{ width: MAIN_SLOT }}>
              <MainButton href={deploy} />
            </li>
          ) : null}
          {SITE_URL && pricing ? (
            <li className={place} style={side}>
              <a className={BAR_ITEM} href={pricing}>
                <BarItemBody icon={Tag} label="Pricing" />
              </a>
            </li>
          ) : null}
          <li className={place} style={side}>
            {menu ?? <SiteMenuItem />}
          </li>
        </ul>
      </nav>
    </>
  );
}
