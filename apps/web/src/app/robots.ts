import { buildRobots, indexingSwitchOn } from "@alchemy/shared/ai-crawlers";
import type { MetadataRoute } from "next";

import { SITE_URL } from "@/lib/site";

/** Private app routes never belong in search results (v5 H9). */
const PRIVATE_PATHS = [
	"/account",
	"/admin",
	"/dashboard",
	"/deploy",
	"/forgot-password",
	"/invite",
	"/login",
	"/reset-password",
	"/servers",
	"/settings",
	"/sign-in",
	"/success",
];

/**
 * Previews and unconfigured deployments are never indexed: without a site URL
 * and NEXT_PUBLIC_SITE_INDEXING (`1` or `true`), every crawler, AI crawlers
 * included, gets "disallow /" and no sitemap. When on, AI crawlers may read
 * public pages like everyone else, and private paths stay closed to them.
 */
export default function robots(): MetadataRoute.Robots {
	return buildRobots({
		baseUrl: SITE_URL,
		indexable: indexingSwitchOn(process.env.NEXT_PUBLIC_SITE_INDEXING),
		privatePaths: PRIVATE_PATHS,
	});
}
