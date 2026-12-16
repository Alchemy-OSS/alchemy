import type { Metadata } from "next";
import Link from "next/link";

import { MobileBar } from "@/components/site/mobile-bar";
import { SearchField } from "@/components/site/search-field";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteHeader } from "@/components/site/site-header";

/*
 * Unknown addresses, on and off `/docs`. Without this file Next.js answers
 * with its own page, which follows the device instead of the theme picked on
 * the site and has no way back into the docs.
 */

export const metadata: Metadata = {
  robots: { follow: false, index: false },
  title: "Page not found",
};

const BUTTON =
  "inline-flex h-11 items-center justify-center rounded-full px-5 font-medium text-[15px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-4 px-4 py-24 text-center">
        <p className="text-muted-foreground text-sm tabular-nums">404</p>
        <h1 className="font-semibold text-3xl tracking-[-0.04em]">
          This page doesn't exist
        </h1>
        <p className="text-muted-foreground">
          The link may be broken, or the page was moved.
        </p>
        <SearchField className="mt-4 max-w-sm" />
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          <Link
            className={`${BUTTON} bg-primary text-primary-foreground hover:bg-primary/90`}
            href="/"
          >
            Docs home
          </Link>
          <Link
            className={`${BUTTON} text-foreground hover:bg-input/60`}
            href="/docs/quickstart"
          >
            Quickstart
          </Link>
        </div>
      </main>
      <SiteFooter />
      <MobileBar />
    </>
  );
}
