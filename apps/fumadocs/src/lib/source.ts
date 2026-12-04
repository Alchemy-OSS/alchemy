import { type InferPageType, llms, loader } from "fumadocs-core/source";
import { lucideIconsPlugin } from "fumadocs-core/source/lucide-icons";
import { metaSchema, pageSchema } from "fumadocs-core/source/schema";
import { defineDocs } from "fumadocs-mdx/macro";
import { z } from "zod";

import { docsMdxOptions } from "./mdx-options";
import { openapi } from "./openapi";
import { endpointMarkdown } from "./openapi-markdown";
import { docsRoute } from "./shared";

const docs = defineDocs({
  dir: "content/docs",
  docs: {
    mdxOptions: docsMdxOptions,
    // The date of the page's last commit, for the sitemap and JSON-LD. Unset
    // when the build has no git history.
    lastModified: true,
    schema: pageSchema.extend({
      // Written into the generated reference pages (`api/reference`) by
      // fumadocs-openapi: the method badge of the sidebar and the schema the
      // page preloads. An open record on purpose: the schema strips unknown
      // keys, so a precise shape would drop what the generator adds later.
      _openapi: z.record(z.string(), z.unknown()).optional(),
    }),
    postprocess: {
      includeProcessedMarkdown: true,
    },
  },
  meta: {
    schema: metaSchema,
  },
});

// See https://fumadocs.dev/docs/headless/source-api for more info
export const source = loader({
  baseUrl: docsRoute,
  source: docs.toFumadocsSource(),
  // `openapi.loaderPlugin()` reads the `_openapi` front matter of the
  // generated API reference pages (fumadocs-openapi's sidebar integration).
  plugins: [lucideIconsPlugin(), openapi.loaderPlugin()],
});

export type DocsPage = InferPageType<typeof source>;

export const docsLlms = llms(source, {
  renderPage: async (page) => {
    // An endpoint page's body is only the generated `<OpenAPIPage>` layout,
    // so its Markdown copy is the operation itself instead.
    const endpoint = page.data._openapi ? await endpointMarkdown(page) : null;
    return `# ${page.data.title} (${page.url})

${endpoint ?? (await page.data.getText("processed"))}`;
  },
});
