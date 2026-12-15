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

/**
 * Whether a link points at the main site. Fumadocs opens every absolute URL
 * in a new tab, but the site and its docs are one product, so links between
 * them stay in the same tab and Back works both ways.
 */
export function isSiteHref(
  href: unknown,
  site: string | null = SITE_URL,
): boolean {
  if (typeof href !== "string" || !site?.length || !href.startsWith(site)) {
    return false;
  }
  const rest = href.slice(site.length);
  return rest === "" || "/?#".includes(rest.charAt(0));
}

/** Paths of the main site that the docs link to. */
export const sitePaths = {
  brand: "/brand",
  dashboard: "/dashboard",
  deploy: "/deploy",
  game: (gameId: string) => `/games/${gameId}`,
  games: "/games",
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

/**
 * Public addresses the docs show in examples.
 *
 * Content pages never hard-code the platform's hosts. They write a token such
 * as `%API_URL%`, and `remarkSiteUrls` (see `source.config.ts`) swaps it for
 * the real value at build time, in prose, code blocks, links and the search
 * index. The defaults below are the hosted Alchemy platform; an operator who
 * deploys their own platform sets the variables in `.env.schema` (the Platform
 * stack does it for them) and the docs show their hosts instead.
 */

/** Hosted Alchemy. Change these when the hosted domains change. */
export const HOSTED_SITE = {
  apiUrl: "https://alchemy-api.titan.tf",
  appUrl: "https://alchemy.titan.tf",
} as const;

export interface SiteUrls {
  /** API host without scheme, for `wss://` examples. */
  apiHost: string;
  /** API origin, no trailing slash. Routes live under `${apiUrl}/api`. */
  apiUrl: string;
  /** Web app host without scheme. */
  appHost: string;
  /** Web app origin, no trailing slash. */
  appUrl: string;
  /** DNS zone of game addresses: servers get `<name>.<gameDnsZone>`. */
  gameDnsZone: string;
}

/** Token name (written as `%NAME%` in content) -> field of {@link SiteUrls}. */
export const SITE_TOKENS = {
  API_HOST: "apiHost",
  API_URL: "apiUrl",
  APP_HOST: "appHost",
  APP_URL: "appUrl",
  GAME_DNS_ZONE: "gameDnsZone",
} as const satisfies Record<string, keyof SiteUrls>;

export type SiteToken = keyof typeof SITE_TOKENS;

const TOKEN_PATTERN = /%([A-Z][A-Z0-9_]*)%/g;
const HOSTNAME =
  /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function readOrigin(name: string, value: string | undefined, fallback: string) {
  const raw = value?.trim();
  if (!raw) {
    return new URL(fallback);
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} must be an absolute URL, got "${raw}".`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`${name} must start with http:// or https://.`);
  }
  if (url.search || url.hash || url.username || url.password) {
    throw new Error(`${name} must be a plain origin, without query or login.`);
  }
  return url;
}

function originOf(url: URL) {
  return `${url.origin}${url.pathname.replace(TRAILING_SLASHES, "")}`;
}

/**
 * Resolve the addresses from the build environment. Unset variables fall back
 * to the hosted platform; the game zone falls back to `play.<app host>`.
 */
export function resolveSiteUrls(
  env: Record<string, string | undefined> = process.env,
): SiteUrls {
  const app = readOrigin(
    "NEXT_PUBLIC_SITE_URL",
    env.NEXT_PUBLIC_SITE_URL,
    HOSTED_SITE.appUrl,
  );
  const api = readOrigin(
    "NEXT_PUBLIC_SERVER_URL",
    env.NEXT_PUBLIC_SERVER_URL,
    HOSTED_SITE.apiUrl,
  );
  const zone =
    env.NEXT_PUBLIC_GAME_DNS_ZONE?.trim().toLowerCase() ||
    `play.${app.hostname}`;
  if (!HOSTNAME.test(zone)) {
    throw new Error(
      `NEXT_PUBLIC_GAME_DNS_ZONE must be a DNS name such as play.yourdomain.com, got "${zone}".`,
    );
  }
  return {
    apiHost: api.host,
    apiUrl: originOf(api),
    appHost: app.host,
    appUrl: originOf(app),
    gameDnsZone: zone,
  };
}

/** Replace every known `%TOKEN%`; unknown ones are left as written. */
export function replaceSiteTokens(text: string, site: SiteUrls): string {
  if (!text.includes("%")) {
    return text;
  }
  return text.replace(TOKEN_PATTERN, (match, name: string) =>
    name in SITE_TOKENS ? site[SITE_TOKENS[name as SiteToken]] : match,
  );
}

/** Names of the `%TOKEN%`s in a text, known or not. */
export function findSiteTokens(text: string): string[] {
  return [...text.matchAll(TOKEN_PATTERN)].map((match) => match[1] as string);
}
