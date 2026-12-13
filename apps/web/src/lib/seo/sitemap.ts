import { isUpstreamBrand } from "@alchemy/shared/branding";
import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import { LEGAL_DOCUMENT_LIST } from "@alchemy/shared/legal";
import type { MetadataRoute } from "next";

import { BRAND } from "@/lib/branding";
import { routes } from "@/lib/routes";

/**
 * Date the public pages last changed in a way that matters to search engines.
 * A build-time constant: bump it with a content change, not on every deploy,
 * so `lastModified` stays truthful.
 */
export const CONTENT_LAST_MODIFIED = "2026-12-02";

/** Every public page that belongs in search results, with its priority. */
export function publicPages(): { path: string; priority: number }[] {
	return [
		{ path: routes.home, priority: 1 },
		{ path: routes.pricing, priority: 0.9 },
		{ path: routes.games, priority: 0.9 },
		...OFFERED_GAME_LIST.map((game) => ({
			path: routes.game(game.id),
			priority: 0.8,
		})),
		{ path: routes.support, priority: 0.5 },
		{ path: routes.platformStatus, priority: 0.3 },
		// The brand kit is Alchemy's own; a white-label site has no such page.
		...(isUpstreamBrand(BRAND) ? [{ path: routes.brand, priority: 0.3 }] : []),
		...LEGAL_DOCUMENT_LIST.map((doc) => ({ path: doc.path, priority: 0.2 })),
	];
}

/**
 * The sitemap: empty unless the deployment may be indexed (a site URL and
 * NEXT_PUBLIC_SITE_INDEXING on), so previews never publish one.
 */
export function buildSitemap(input: {
	indexable: boolean;
	lastModified?: string;
	siteUrl: string | null;
}): MetadataRoute.Sitemap {
	const { siteUrl } = input;
	if (!(input.indexable && siteUrl)) {
		return [];
	}
	const lastModified = input.lastModified ?? CONTENT_LAST_MODIFIED;
	return publicPages().map(({ path, priority }) => ({
		changeFrequency: "weekly",
		lastModified,
		priority,
		url: `${siteUrl}${path === "/" ? "" : path}`,
	}));
}
