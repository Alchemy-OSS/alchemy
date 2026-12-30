import { buildOpenApiDocument } from "@alchemy/shared/openapi";
import { PUBLISHED_API_ROUTES } from "@alchemy/shared/openapi-published";
import type { Document } from "fumadocs-openapi";
import { createOpenAPI } from "fumadocs-openapi/server";

import { PLAYGROUND_PROXY_PATH } from "./playground-proxy";
import { resolveSiteUrls } from "./site";

/**
 * The schema id the generated reference pages name in
 * `<APIPage document="alchemy" />`.
 */
export const OPENAPI_DOCUMENT_ID = "alchemy";

/** Version label of the document, as in the generated reference pages. */
const DOCUMENT_VERSION = "v4";

/**
 * The OpenAPI 3.1 document of every route, built from the route registry in
 * `@alchemy/shared/openapi`: the same document the API serves at
 * `/api/openapi.json`, so the reference pages cannot drift from the API. The
 * server address is the API the docs point at (`%API_URL%`).
 */
export function alchemyOpenApiDocument(): Document {
  return {
    ...buildOpenApiDocument(PUBLISHED_API_ROUTES, {
      serverUrl: resolveSiteUrls().apiUrl,
      version: DOCUMENT_VERSION,
    }),
    tags: referenceTags(PUBLISHED_API_ROUTES),
  } as Document;
}

/**
 * One OpenAPI tag per route group, in registry order, with the description
 * that becomes the front matter of its reference page
 * (`content/docs/api/reference/<tag>.mdx`).
 */
export function referenceTags(
  routes: readonly { tag: string }[],
): { description: string; name: string }[] {
  const counts = new Map<string, number>();
  for (const { tag } of routes) {
    counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => ({
    description: `${count === 1 ? "The" : `All ${count}`} ${name} ${count === 1 ? "route" : "routes"} of the Alchemy API: auth, permissions, parameters, schemas and a request playground.`,
    name,
  }));
}

/**
 * The document cut down to the operations one page renders. The full
 * document is about 350 kB, and the page props carry it to the browser, so
 * every endpoint page sends only its own path items. The routes' schemas are
 * inline (no `$ref`s into `components`), so nothing else is needed.
 */
export function pickOperations(
  document: Document,
  operations: readonly { method: string; path: string }[],
): Document {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const { method, path } of operations) {
    const item = document.paths?.[path] as Record<string, unknown> | undefined;
    const operation = item?.[method];
    if (operation) {
      paths[path] ??= {};
      (paths[path] as Record<string, unknown>)[method] = operation;
    }
  }
  return { ...document, paths } as Document;
}

/**
 * Render-time OpenAPI server. Kept free of UI imports so `source.ts` can use
 * its `loaderPlugin()` (the method badges in the sidebar). The `<APIPage />`
 * renderer lives in `@/components/api-page`.
 */
export const openapi = createOpenAPI({
  input: { [OPENAPI_DOCUMENT_ID]: alchemyOpenApiDocument },
  proxyUrl: PLAYGROUND_PROXY_PATH,
});
