import type { GeneratedPageProps } from "fumadocs-openapi";

import { openapi, pickOperations } from "@/lib/openapi";
import { OpenAPIPage } from "./api-page.client";

/**
 * Server component for the `<OpenAPIPage />` of the generated API reference pages
 * (`content/docs/api/reference`). It hands the client renderer only the
 * operations of this page, not the whole document.
 *
 * Kept out of `@/lib/openapi` so the UI is only pulled into the page render
 * path, never into `source.ts`.
 */
export async function APIPage(props: GeneratedPageProps) {
  const { bundled } = await openapi.getSchema(props.document);
  return (
    <OpenAPIPage
      {...props}
      payload={{
        bundled: pickOperations(bundled, props.operations ?? []),
        proxyUrl: openapi.options.proxyUrl,
      }}
    />
  );
}
