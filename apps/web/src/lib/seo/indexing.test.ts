/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { resolveSiteIndexable } from "../site";
import { buildPageMetadata } from "./metadata";
import { buildSitemap } from "./sitemap";

const URL_ONLY = { NEXT_PUBLIC_SITE_URL: "https://alchemy.example" };

describe("indexing switch", () => {
	test("unset: not indexable", () => {
		expect(resolveSiteIndexable({})).toBe(false);
	});

	test("a site URL alone does not make a preview indexable", () => {
		expect(resolveSiteIndexable(URL_ONLY)).toBe(false);
	});

	test("site URL plus the switch set to 1 or true is indexable", () => {
		expect(
			resolveSiteIndexable({ ...URL_ONLY, NEXT_PUBLIC_SITE_INDEXING: "1" })
		).toBe(true);
		expect(
			resolveSiteIndexable({ ...URL_ONLY, NEXT_PUBLIC_SITE_INDEXING: " TRUE " })
		).toBe(true);
	});

	test("the switch without a site URL stays off", () => {
		expect(resolveSiteIndexable({ NEXT_PUBLIC_SITE_INDEXING: "1" })).toBe(
			false
		);
		expect(
			resolveSiteIndexable({
				NEXT_PUBLIC_SITE_INDEXING: "1",
				NEXT_PUBLIC_SITE_URL: "  ",
			})
		).toBe(false);
	});

	test("other switch values stay off", () => {
		for (const value of ["", "0", "false", "yes", "on"]) {
			expect(
				resolveSiteIndexable({ ...URL_ONLY, NEXT_PUBLIC_SITE_INDEXING: value })
			).toBe(false);
		}
	});
});

describe("what the switch controls", () => {
	const page = {
		description: "A page.",
		path: "/pricing",
		title: "Pricing · Alchemy",
	};

	test("off: no canonical points at the preview", () => {
		const metadata = buildPageMetadata(page, {
			indexable: false,
			siteUrl: URL_ONLY.NEXT_PUBLIC_SITE_URL,
		});
		expect(metadata.alternates).toBeUndefined();
	});

	test("on: canonical is the page path", () => {
		const metadata = buildPageMetadata(page, {
			indexable: true,
			siteUrl: URL_ONLY.NEXT_PUBLIC_SITE_URL,
		});
		expect(metadata.alternates?.canonical).toBe("/pricing");
	});

	test("share cards name the page URL and keep a picture", () => {
		const withRoot = buildPageMetadata(page, {
			indexable: true,
			siteUrl: URL_ONLY.NEXT_PUBLIC_SITE_URL,
		});
		expect(withRoot.openGraph?.url).toBe("https://alchemy.example/pricing");
		// A page's own openGraph replaces the root one, so the root card must be named.
		expect(withRoot.openGraph?.images).toBeDefined();
		expect(withRoot.title).toEqual({ absolute: page.title });
		const own = buildPageMetadata(
			{ ...page, ownImage: true },
			{ indexable: true, siteUrl: null }
		);
		// Its own opengraph-image file applies only when images is left unset.
		expect(own.openGraph && "images" in own.openGraph).toBe(false);
		expect(own.openGraph && "url" in own.openGraph).toBe(false);
	});

	test("off: the sitemap is empty, even with a site URL", () => {
		expect(
			buildSitemap({
				indexable: false,
				siteUrl: URL_ONLY.NEXT_PUBLIC_SITE_URL,
			})
		).toEqual([]);
		expect(buildSitemap({ indexable: true, siteUrl: null })).toEqual([]);
	});
});
