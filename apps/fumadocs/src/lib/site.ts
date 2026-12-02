/**
 * The main Alchemy site, which the docs share a header and footer with.
 * The docs run on their own host, so every link back is absolute.
 */

/** Main site used by `next dev` when NEXT_PUBLIC_SITE_URL is unset. */
export const LOCAL_SITE_URL = "http://localhost:3001";

const TRAILING_SLASHES = /\/+$/;

export interface SiteEnv {
  NEXT_PUBLIC_SITE_URL?: string;
  NODE_ENV?: string;
}

/**
 * Origin of the main site, or null when links to it must be hidden.
 * Development falls back to the local web app; production never does.
 */
export function resolveSiteUrl(env: SiteEnv): string | null {
  const configured = env.NEXT_PUBLIC_SITE_URL?.trim().replace(
    TRAILING_SLASHES,
    "",
  );
  if (configured) {
    return configured;
  }
  return env.NODE_ENV === "production" ? null : LOCAL_SITE_URL;
}

export const SITE_URL: string | null = resolveSiteUrl({
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  NODE_ENV: process.env.NODE_ENV,
});

/** A page of the main site, or null without a site URL. */
export function siteHref(path = "/"): string | null {
  if (!SITE_URL) {
    return null;
  }
  return `${SITE_URL}${path.startsWith("/") ? "" : "/"}${path}`;
}

/** Paths of the main site that the docs link to. */
export const sitePaths = {
  dashboard: "/dashboard",
  deploy: "/deploy",
  game: (gameId: string) => `/games/${gameId}`,
  home: "/",
  legal: (documentId: string) => `/legal/${documentId}`,
  login: "/login",
  pricing: "/pricing",
  status: "/status",
  support: "/support",
} as const;

/**
 * The page shell of the main site: a 24px gutter (16px on phones) that stops
 * growing on very wide screens. Header, landing and footer share it, so their
 * left edges line up with the docs sidebar.
 */
export const SHELL = "mx-auto w-full max-w-[1760px] px-4 sm:px-6";

/**
 * The header and footer bars: the same gutter as SHELL but no width cap, so
 * they stay full width on very wide screens (same as the main site).
 */
export const BAR_SHELL = "w-full px-4 sm:px-6";
