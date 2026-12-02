import { COMPANY } from "@alchemy/shared/company";
import { GAME_GROUPS } from "@alchemy/shared/game-groups";
import { GITHUB_URL, LICENSE_NAME, TAGLINE } from "@alchemy/shared/github";
import { LEGAL_DOCUMENT_LIST } from "@alchemy/shared/legal";
import { Heart } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/cn";
import { docsRoute } from "@/lib/shared";
import { BAR_SHELL, SITE_URL, siteHref, sitePaths } from "@/lib/site";

import { BackToTop, FooterNav, type FooterNavColumn } from "./footer-parts";
import { GithubMark, StarCount } from "./github-link";
import { ThemeButton } from "./site-header";

/*
 * The footer of the main site (apps/web/src/components/site-footer.tsx), which
 * follows the footer of ryuhq.com, with absolute links back to the main site.
 * Keep the two in step.
 */

/** Short labels for the legal row, in the order ryuhq.com lists them. */
const LEGAL_ORDER = ["privacy", "terms", "refunds", "acceptable-use"];
const LEGAL_LABELS: Record<string, string> = {
  "acceptable-use": "Acceptable use",
  privacy: "Privacy",
  refunds: "Refunds",
  terms: "Terms",
};

const LEGAL_LINKS = LEGAL_DOCUMENT_LIST.toSorted(
  (a, b) => LEGAL_ORDER.indexOf(a.id) - LEGAL_ORDER.indexOf(b.id),
);

const DOCS_LINKS = [
  ["Documentation", docsRoute],
  ["Quickstart", `${docsRoute}/quickstart`],
  ["Server panel", `${docsRoute}/panel`],
  ["API", `${docsRoute}/api`],
  ["Self-hosting", `${docsRoute}/self-hosting`],
] as const;

const UNDERLINE_LINK =
  "underline-offset-4 transition-colors hover:text-foreground hover:underline";

const LEAD_LINK = cn(
  UNDERLINE_LINK,
  "inline-flex min-h-10 items-center sm:min-h-0",
);

const BUTTON =
  "inline-flex h-9 shrink-0 items-center justify-center whitespace-nowrap rounded-full border px-4 font-medium text-sm transition-colors";
const PRIMARY_BUTTON = cn(
  BUTTON,
  "border-transparent bg-primary text-primary-foreground hover:bg-primary/90",
);
const OUTLINE_BUTTON = cn(
  BUTTON,
  "border-border bg-background hover:bg-accent hover:text-foreground",
);

function SiteLink({
  path,
  className,
  children,
}: {
  path: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <li>
      <a className={className} href={siteHref(path) ?? undefined}>
        {children}
      </a>
    </li>
  );
}

/** The link columns, as on the main site (`footerColumns` there). */
function footerColumns(): FooterNavColumn[] {
  const columns: FooterNavColumn[] = [];
  if (SITE_URL) {
    for (const group of GAME_GROUPS) {
      columns.push({
        id: group.id,
        links: group.games.map((game) => (
          <SiteLink key={game.id} path={sitePaths.game(game.id)}>
            {game.name}
          </SiteLink>
        )),
        title: group.longTitle,
      });
    }
    columns.push({
      id: "product",
      links: (
        <>
          <SiteLink path={sitePaths.pricing}>Pricing</SiteLink>
          <SiteLink path={sitePaths.deploy}>Deploy a server</SiteLink>
          <SiteLink path={sitePaths.dashboard}>Dashboard</SiteLink>
          <SiteLink path={sitePaths.brand}>Brand kit</SiteLink>
        </>
      ),
      title: "Product",
    });
  }
  columns.push(
    {
      id: "docs",
      links: DOCS_LINKS.map(([label, href]) => (
        <li key={label}>
          <Link href={href}>{label}</Link>
        </li>
      )),
      title: "Docs",
    },
    {
      id: "open-source",
      links: (
        <>
          <li>
            <a href={GITHUB_URL} rel="noopener" target="_blank">
              Source code
            </a>
          </li>
          <li>
            <a
              href={`${GITHUB_URL}/blob/main/LICENSE`}
              rel="noopener"
              target="_blank"
            >
              {LICENSE_NAME} license
            </a>
          </li>
          <li>
            <a href="https://alchemy.run" rel="noopener" target="_blank">
              Built with Alchemy
            </a>
          </li>
          <li>
            <a
              href="https://www.hetzner.com/cloud"
              rel="noopener"
              target="_blank"
            >
              Hetzner Cloud
            </a>
          </li>
        </>
      ),
      title: "Open source",
    },
  );
  return columns;
}

export function SiteFooter({ className }: { className?: string }) {
  return (
    <footer className={cn("bg-background pt-8 pb-16 md:pt-16", className)}>
      <div className={BAR_SHELL}>
        {/* Lead: what Alchemy is, where to get help, where to start. */}
        <div className="grid gap-8 pb-10 md:pb-12 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end lg:gap-16">
          <div className="flex flex-col gap-5">
            <p className="max-w-md text-balance font-medium text-2xl tracking-[-0.03em] md:text-3xl">
              {TAGLINE}
            </p>
            {SITE_URL ? (
              <ul className="flex flex-wrap items-center gap-x-5 gap-y-1 text-muted-foreground text-sm">
                <SiteLink className={LEAD_LINK} path={sitePaths.support}>
                  Support
                </SiteLink>
                <SiteLink className={LEAD_LINK} path={sitePaths.status}>
                  Status
                </SiteLink>
              </ul>
            ) : null}
          </div>
          {SITE_URL ? (
            <ul className="flex flex-wrap items-center gap-2 lg:justify-end">
              <SiteLink className={PRIMARY_BUTTON} path={sitePaths.deploy}>
                Deploy a server
              </SiteLink>
              <SiteLink className={OUTLINE_BUTTON} path={sitePaths.pricing}>
                Pricing
              </SiteLink>
              <SiteLink className={OUTLINE_BUTTON} path={sitePaths.login}>
                Sign in
              </SiteLink>
            </ul>
          ) : null}
        </div>

        <nav aria-label="Footer">
          <FooterNav
            className="grid md:grid-cols-3 md:gap-x-8 md:gap-y-10 md:py-16 xl:grid-cols-6"
            columns={footerColumns()}
          />
        </nav>

        {/* Bottom bar. Row 1: legal links and display controls. Row 2: the
            company and the repository. Row 3: the trademark notice. */}
        <div className="flex flex-col gap-6 text-muted-foreground text-sm md:pt-8">
          <div className="flex flex-col-reverse items-start justify-between gap-4 sm:flex-row sm:items-center">
            {SITE_URL ? (
              <nav aria-label="Legal">
                <ul className="flex flex-wrap items-center gap-x-6 gap-y-2">
                  {LEGAL_LINKS.map((doc) => (
                    <SiteLink
                      className="inline-flex min-h-10 items-center transition-colors hover:text-foreground sm:min-h-0"
                      key={doc.id}
                      path={sitePaths.legal(doc.id)}
                    >
                      {LEGAL_LABELS[doc.id] ?? doc.title}
                    </SiteLink>
                  ))}
                </ul>
              </nav>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2 [&>button]:size-10 [&>button]:rounded-full [&>button]:bg-secondary sm:[&>button]:size-8">
              <ThemeButton />
              <BackToTop />
            </div>
          </div>

          <div className="flex flex-col items-start justify-between gap-3 text-xs sm:flex-row sm:items-center">
            <p>
              © {new Date().getFullYear()} {COMPANY.legalName}
              <span className="hidden md:inline">
                {" "}
                · {COMPANY.country} · UEN {COMPANY.uen}
              </span>
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <a
                aria-label="Alchemy on GitHub"
                className="group inline-flex items-center gap-2 transition-colors hover:text-foreground max-sm:min-h-10"
                href={GITHUB_URL}
                rel="noopener"
                target="_blank"
              >
                <GithubMark className="size-4" />
                <StarCount />
              </a>
              <span className="inline-flex items-center gap-1">
                Designed with
                <Heart
                  aria-label="love"
                  className="size-3 fill-red-400 text-red-400 dark:fill-red-400/90 dark:text-red-400/90"
                  role="img"
                />
                by
                <a
                  className={UNDERLINE_LINK}
                  href={COMPANY.url}
                  rel="noopener"
                  target="_blank"
                >
                  {COMPANY.shortName}
                </a>
              </span>
            </div>
          </div>

          <p className="max-w-3xl text-xs">
            Game names and logos are trademarks of their respective owners. Not
            affiliated with any game publisher. Not an official Minecraft
            product. Not approved by or associated with Mojang or Microsoft.
          </p>
        </div>
      </div>
    </footer>
  );
}
