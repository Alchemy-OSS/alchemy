import {
  buildRobots,
  indexingSwitchOn,
  type RobotsFile,
} from "@alchemy/shared/ai-crawlers";

const TRAILING_SLASHES = /\/+$/;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "[::1]"]);

export interface DocsRobotsEnv {
  NEXT_PUBLIC_DOCS_INDEXING?: string;
  NEXT_PUBLIC_DOCS_URL?: string;
}

/** The docs origin when it is a public http(s) URL, else null. */
export function publicDocsUrl(value: string | undefined): string | null {
  const trimmed = value?.trim().replace(TRAILING_SLASHES, "");
  if (!trimmed) {
    return null;
  }
  try {
    const url = new URL(trimmed);
    const web = url.protocol === "https:" || url.protocol === "http:";
    return web && !LOCAL_HOSTS.has(url.hostname) ? trimmed : null;
  } catch {
    return null;
  }
}

/** The search API of the docs is no page. */
export const DOCS_PRIVATE_PATHS = ["/api/"] as const;

/** Files written for agents, named so AI crawlers find them. */
export const DOCS_AGENT_PATHS = [
  "/llms.txt",
  "/llms-full.txt",
  "/llms.mdx/",
  "/setup.md",
] as const;

/**
 * robots.txt of the docs. Indexing is on only with a public
 * NEXT_PUBLIC_DOCS_URL and NEXT_PUBLIC_DOCS_INDEXING set to `1` or `true`;
 * otherwise "/" is closed to every crawler, AI crawlers included, and there
 * is no sitemap line.
 */
export function docsRobots(env: DocsRobotsEnv): RobotsFile {
  const baseUrl = publicDocsUrl(env.NEXT_PUBLIC_DOCS_URL);
  return buildRobots({
    agentPaths: DOCS_AGENT_PATHS,
    baseUrl,
    indexable: indexingSwitchOn(env.NEXT_PUBLIC_DOCS_INDEXING),
    privatePaths: DOCS_PRIVATE_PATHS,
  });
}
