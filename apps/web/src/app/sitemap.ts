import type { MetadataRoute } from "next";

import { buildSitemap } from "@/lib/seo/sitemap";
import { SITE_INDEXABLE, SITE_URL } from "@/lib/site";

/** Public marketing pages (v5 H9); empty unless the site may be indexed. */
export default function sitemap(): MetadataRoute.Sitemap {
	return buildSitemap({ indexable: SITE_INDEXABLE, siteUrl: SITE_URL });
}
