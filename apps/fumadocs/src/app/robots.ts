import type { MetadataRoute } from "next";

import { docsRobots } from "@/lib/docs-robots";

export default function robots(): MetadataRoute.Robots {
  return docsRobots({
    NEXT_PUBLIC_DOCS_INDEXING: process.env.NEXT_PUBLIC_DOCS_INDEXING,
    NEXT_PUBLIC_DOCS_URL: process.env.NEXT_PUBLIC_DOCS_URL,
  });
}
