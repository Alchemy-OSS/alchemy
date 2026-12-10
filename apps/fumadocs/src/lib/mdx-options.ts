import { remarkBlockId } from "fumadocs-core/mdx-plugins/remark-block-id";
import { remarkMdxFiles } from "fumadocs-core/mdx-plugins/remark-mdx-files";
import { applyMdxPreset } from "fumadocs-mdx/config";

import { remarkMermaidFence } from "./remark-mermaid-fence";
import { remarkSiteUrls } from "./remark-site-urls";

/**
 * MDX options of the docs collection: the Fumadocs preset plus the site
 * address tokens, two Markdown shortcuts and block ids.
 *
 * - `%API_URL%`, `%APP_URL%`, `%GAME_DNS_ZONE%` and the other tokens of
 *   `site.ts` become the real addresses (see `remarkSiteUrls`). The options of
 *   a collection replace the global ones of `source.config.ts`, so the plugin
 *   must be listed here or the tokens reach readers as written.
 * - ```mermaid alt="..." draws a chart through `<Mermaid>`.
 * - ```files draws a folder tree through `<Files>`, `<Folder>` and `<File>`.
 * - Every paragraph, image and list item gets a stable `id` and
 *   `data-block="feedback"`, so a link or a future feedback form can point at
 *   one block of a page. The Markdown copy of the page is unchanged.
 *
 * They run before the preset's search indexing, and the Markdown copy of each
 * page keeps the fenced blocks as written.
 */
export const docsMdxOptions = applyMdxPreset({
  // Remote images are still sized at build time, but a slow or failed fetch
  // no longer fails the whole docs build.
  remarkImageOptions: { external: { timeout: 15_000 }, onError: "ignore" },
  remarkPlugins: [
    remarkSiteUrls,
    remarkMermaidFence,
    remarkMdxFiles,
    [remarkBlockId, { addDataAttribute: "feedback" }],
  ],
});
