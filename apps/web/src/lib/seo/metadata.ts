import { TAGLINE } from "@alchemy/shared/github";
import type { Metadata } from "next";

import { BRAND } from "@/lib/branding";
import { SITE_INDEXABLE, SITE_URL } from "@/lib/site";

/**
 * Per-page metadata for the public pages: one full title, one description,
 * the canonical path, and OpenGraph and Twitter cards that name the page URL.
 * Pure builders take the indexing state; `pageMetadata` binds the deployed one.
 */

/** The brand name (white-label `NEXT_PUBLIC_BRAND_NAME`, default "Alchemy"). */
export const SITE_NAME = BRAND.name;

/** Google shows about 60 characters of a title and 155 of a description. */
export const TITLE_MAX = 60;
export const DESCRIPTION_MAX = 155;

/** Suffix every public page title ends with. */
export const TITLE_SUFFIX = ` · ${SITE_NAME}`;

/** The root share card (`app/opengraph-image.tsx`), for pages without their own. */
export const ROOT_OG_IMAGE = {
	alt: `${SITE_NAME}: ${TAGLINE}`,
	height: 630,
	url: "/opengraph-image",
	width: 1200,
} as const;

export interface PageSeo {
	description: string;
	/** Whether the page folder has its own `opengraph-image.tsx`. */
	ownImage?: boolean;
	/** Path from the site root, "/" for home. */
	path: string;
	/** Full title as search results show it, suffix included. */
	title: string;
}

export interface SeoContext {
	indexable: boolean;
	siteUrl: string | null;
}

/** The first candidate that fits in `max` characters, else the last one cut to fit. */
export function fitText(candidates: readonly string[], max: number): string {
	const fit = candidates.find((candidate) => candidate.length <= max);
	if (fit !== undefined) {
		return fit;
	}
	const last = candidates.at(-1) ?? "";
	return `${last.slice(0, max - 3).trimEnd()}...`;
}

/** "<lead> · Alchemy", or the lead alone when the suffix would not fit. */
export function withSuffix(lead: string): string {
	return fitText([`${lead}${TITLE_SUFFIX}`, lead], TITLE_MAX);
}

/** Absolute URL of a path when the site URL is known. */
export function absoluteUrl(path: string, siteUrl: string | null): string {
	if (!siteUrl) {
		return path;
	}
	return path === "/" ? siteUrl : `${siteUrl}${path}`;
}

/**
 * Metadata of one public page. Without indexing (previews) no canonical is
 * emitted, so no search engine is told the preview is the main copy.
 */
export function buildPageMetadata(page: PageSeo, ctx: SeoContext): Metadata {
	const images = page.ownImage ? {} : { images: [ROOT_OG_IMAGE] };
	return {
		...(ctx.indexable ? { alternates: { canonical: page.path } } : {}),
		description: page.description,
		openGraph: {
			description: page.description,
			siteName: SITE_NAME,
			title: page.title,
			type: "website",
			...(ctx.siteUrl ? { url: absoluteUrl(page.path, ctx.siteUrl) } : {}),
			...images,
		},
		title: { absolute: page.title },
		twitter: {
			card: "summary_large_image",
			description: page.description,
			title: page.title,
			...images,
		},
	};
}

/** {@link buildPageMetadata} for this deployment. */
export function pageMetadata(page: PageSeo): Metadata {
	return buildPageMetadata(page, {
		indexable: SITE_INDEXABLE,
		siteUrl: SITE_URL,
	});
}
