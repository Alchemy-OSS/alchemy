import { defineConfig } from "fumadocs-mdx/config";

import { remarkSiteUrls } from "./src/lib/remark-site-urls";

// Collections are declared with the macro API in `src/lib/source.ts`. This
// file only adds to the MDX pipeline they all share.
export default defineConfig({
  mdxOptions: {
    // First in the list, so headings, the search index and the processed
    // markdown all see real addresses instead of `%API_URL%` tokens.
    remarkPlugins: (plugins) => [remarkSiteUrls, ...plugins],
  },
});
