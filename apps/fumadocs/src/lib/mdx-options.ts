import { remarkMdxFiles } from "fumadocs-core/mdx-plugins/remark-mdx-files";
import { applyMdxPreset } from "fumadocs-mdx/config";

import { remarkMermaidFence } from "./remark-mermaid-fence";

/**
 * MDX options of the docs collection: the Fumadocs preset plus two Markdown
 * shortcuts.
 *
 * - ```mermaid alt="..." draws a chart through `<Mermaid>`.
 * - ```files draws a folder tree through `<Files>`, `<Folder>` and `<File>`.
 *
 * Both run before the preset's search indexing, and the Markdown copy of each
 * page keeps the fenced blocks as written.
 */
export const docsMdxOptions = applyMdxPreset({
  remarkPlugins: [remarkMermaidFence, remarkMdxFiles],
});
