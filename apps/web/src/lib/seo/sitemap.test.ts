/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { OFFERED_GAME_LIST as GAME_LIST } from "@alchemy/shared/game-tier";
import { LEGAL_DOCUMENT_LIST } from "@alchemy/shared/legal";

import { buildSitemap, CONTENT_LAST_MODIFIED } from "./sitemap";

const SITE = "https://alchemy.example";

const PRIVATE_PREFIXES = [
	"/account",
	"/admin",
	"/dashboard",
	"/deploy",
	"/forgot-password",
	"/invite",
	"/login",
	"/reset-password",
	"/s/",
	"/servers",
	"/settings",
	"/sign-in",
	"/success",
	"/w/",
];

function paths(): string[] {
	return buildSitemap({ indexable: true, siteUrl: SITE }).map((entry) => {
		expect(entry.url.startsWith(SITE)).toBe(true);
		return entry.url.slice(SITE.length) || "/";
	});
}

describe("sitemap when the site may be indexed", () => {
	test("holds every public page once", () => {
		const listed = paths();
		const expected = [
			"/",
			"/pricing",
			"/games",
			"/support",
			"/status",
			"/brand",
			...GAME_LIST.map((game) => `/games/${game.id}`),
			...LEGAL_DOCUMENT_LIST.map((doc) => doc.path),
		];
		expect(listed.toSorted()).toEqual(expected.toSorted());
		expect(new Set(listed).size).toBe(listed.length);
	});

	test("lists no private or customer page", () => {
		for (const path of paths()) {
			for (const prefix of PRIVATE_PREFIXES) {
				expect(path.startsWith(prefix)).toBe(false);
			}
		}
	});

	test("every entry carries the build-time last change date", () => {
		expect(Number.isNaN(Date.parse(CONTENT_LAST_MODIFIED))).toBe(false);
		for (const entry of buildSitemap({ indexable: true, siteUrl: SITE })) {
			expect(entry.lastModified).toBe(CONTENT_LAST_MODIFIED);
		}
		const bumped = buildSitemap({
			indexable: true,
			lastModified: "2027-01-02",
			siteUrl: SITE,
		});
		expect(bumped.every((entry) => entry.lastModified === "2027-01-02")).toBe(
			true
		);
	});

	test("the home page is the site URL without a trailing slash", () => {
		const [home] = buildSitemap({ indexable: true, siteUrl: SITE });
		expect(home?.url).toBe(SITE);
		expect(home?.priority).toBe(1);
	});
});
