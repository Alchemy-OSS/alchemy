/**
 * The public address of the docs site, and whether search engines may index
 * it. A preview build with a URL stays out of search results until the
 * launch sets NEXT_PUBLIC_DOCS_INDEXING, so it never competes with the real
 * domain.
 */

/** Docs origin used by `next dev` when NEXT_PUBLIC_DOCS_URL is unset. */
export const LOCAL_DOCS_URL = "http://localhost:4000";

const TRAILING_SLASHES = /\/+$/;
const SWITCH_ON = new Set(["1", "true"]);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

export interface DocsEnv {
  NEXT_PUBLIC_DOCS_INDEXING?: string;
  NEXT_PUBLIC_DOCS_URL?: string;
  NODE_ENV?: string;
}

function configuredUrl(env: DocsEnv): string | null {
  const value = env.NEXT_PUBLIC_DOCS_URL?.trim().replace(TRAILING_SLASHES, "");
  if (!value) {
    return null;
  }
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

/**
 * Origin of the docs site, or null when it is unknown. Development falls back
 * to the local docs app; a production build never does.
 */
export function resolveDocsUrl(env: DocsEnv): string | null {
  const configured = configuredUrl(env);
  if (configured) {
    return configured;
  }
  return env.NODE_ENV === "production" ? null : LOCAL_DOCS_URL;
}

/**
 * True only when the docs have a public URL and the launch turned indexing
 * on with NEXT_PUBLIC_DOCS_INDEXING set to "1" or "true". A localhost URL is
 * never indexable.
 */
export function resolveDocsIndexable(env: DocsEnv): boolean {
  const url = configuredUrl(env);
  const flag = env.NEXT_PUBLIC_DOCS_INDEXING?.trim().toLowerCase() ?? "";
  if (!(url && SWITCH_ON.has(flag))) {
    return false;
  }
  return !LOCAL_HOSTS.has(new URL(url).hostname);
}

const env: DocsEnv = {
  NEXT_PUBLIC_DOCS_INDEXING: process.env.NEXT_PUBLIC_DOCS_INDEXING,
  NEXT_PUBLIC_DOCS_URL: process.env.NEXT_PUBLIC_DOCS_URL,
  NODE_ENV: process.env.NODE_ENV,
};

export const DOCS_URL: string | null = resolveDocsUrl(env);

/** Whether search engines may index the docs. Robots and the sitemap read it. */
export const DOCS_INDEXABLE: boolean = resolveDocsIndexable(env);

/**
 * Base for absolute URLs in metadata. Next needs one even without a public
 * URL, so a build without one falls back to the local address, which is
 * never indexable.
 */
export const METADATA_BASE = new URL(DOCS_URL ?? LOCAL_DOCS_URL);

/** Absolute URL of a docs path, or null without a docs URL. */
export function docsAbsoluteUrl(
  path: string,
  base: string | null = DOCS_URL,
): string | null {
  if (!base) {
    return null;
  }
  return `${base}${path.startsWith("/") ? "" : "/"}${path}`;
}
