/**
 * Public addresses the docs show in examples.
 *
 * Content pages never hard-code the platform's hosts. They write a token such
 * as `%API_URL%`, and `remarkSiteUrls` (see `source.config.ts`) swaps it for
 * the real value at build time, in prose, code blocks, links and the search
 * index. The defaults below are the hosted Alchemy Game Cloud; an operator who
 * deploys their own platform sets the variables in `.env.schema` (the Platform
 * stack does it for them) and the docs show their hosts instead.
 */

/** Hosted Alchemy Game Cloud. Change these when the hosted domains change. */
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
const TRAILING_SLASHES = /\/+$/;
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
