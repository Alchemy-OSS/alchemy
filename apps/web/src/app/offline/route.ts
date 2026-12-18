import { BRAND_MARK_PATH, BRAND_MARK_VIEWBOX } from "@alchemy/shared/brand";

import { BRAND, brandLogoSources } from "@/lib/branding";
import { offlinePageHtml } from "@/lib/offline/page";

/**
 * The offline page (#79). The offline worker (public/sw.js) caches it on
 * install and shows it when a page load fails with no network. Built once
 * per deploy; a plain HTML document so it needs no scripts or styles from
 * the build to render.
 */
export const dynamic = "force-static";

export function GET() {
	const html = offlinePageHtml({
		// A brand logo is a remote image that cannot load offline: the brand
		// name in the copy stands in for it.
		mark: brandLogoSources(BRAND)
			? undefined
			: { path: BRAND_MARK_PATH, viewBox: BRAND_MARK_VIEWBOX },
		name: BRAND.name,
		primaryColor: BRAND.primaryColor ?? undefined,
		shortName: BRAND.shortName,
	});
	return new Response(html, {
		headers: {
			"Cache-Control": "no-cache",
			"Content-Type": "text/html; charset=utf-8",
			"X-Robots-Tag": "noindex",
		},
	});
}
