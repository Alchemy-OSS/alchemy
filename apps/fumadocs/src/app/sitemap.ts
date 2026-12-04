import type { MetadataRoute } from "next";

import { DOCS_INDEXABLE, DOCS_URL } from "@/lib/docs-site";
import { buildDocsSitemap } from "@/lib/seo";
import { source } from "@/lib/source";

// Every docs page, the generated API reference included, from the same
// source as the pages. Empty until the launch turns indexing on with
// NEXT_PUBLIC_DOCS_INDEXING.
export default function sitemap(): MetadataRoute.Sitemap {
  return buildDocsSitemap(
    source.getPages().map((page) => ({
      lastModified: page.data.lastModified,
      url: page.url,
    })),
    { docsUrl: DOCS_URL, indexable: DOCS_INDEXABLE },
  );
}
