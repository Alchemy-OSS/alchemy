import { describe, expect, test } from "bun:test";
import {
	isValidSiteFileName,
	safeSiteFileName,
	siteFileDelivery,
	siteFilePath,
} from "./site-files";
import {
	CreateSiteInputSchema,
	CreateSitePageInputSchema,
	isSiteBlockName,
	isValidPageSlug,
	SITE_HOME_SLUG,
	SITE_PAGE_BODY_MAX_CHARS,
	SiteAccentSchema,
	SiteLabelSchema,
	SitePageBodySchema,
	SitePageSlugSchema,
	siteHostname,
	sitePagePath,
	slugFromTitle,
	UpdateSitePageInputSchema,
} from "./sites";

describe("site label", () => {
	test("accepts a plain label and lowercases it", () => {
		expect(SiteLabelSchema.parse("  Red-Rock  ")).toBe("red-rock");
	});

	test.each([
		["too short", "ab"],
		["too long", "a".repeat(33)],
		["leading hyphen", "-clan"],
		["trailing hyphen", "clan-"],
		["double hyphen (punycode look-alike)", "xn--clan"],
		["dot", "my.clan"],
		["underscore", "my_clan"],
		["space", "my clan"],
		["slash", "clan/x"],
		["non ASCII", "clän"],
	])("refuses %s", (_name, label) => {
		expect(SiteLabelSchema.safeParse(label).success).toBe(false);
	});

	test.each(["www", "admin", "api", "panel", "status", "mail", "auth"])(
		"refuses the reserved name %s",
		(label) => {
			expect(SiteLabelSchema.safeParse(label).success).toBe(false);
		}
	);

	test("refuses a default server slug, so a site cannot pose as another server", () => {
		expect(SiteLabelSchema.safeParse("mc-abc123").success).toBe(false);
		expect(SiteLabelSchema.safeParse("tf2-9f8e7d").success).toBe(false);
	});

	test("the address is the label under the zone, or nothing without a zone", () => {
		expect(siteHostname("red-rock", "sites.example")).toBe(
			"red-rock.sites.example"
		);
		expect(siteHostname("red-rock", null)).toBeNull();
	});
});

describe("page slug", () => {
	test("accepts letters, digits and single hyphens", () => {
		expect(SitePageSlugSchema.parse("How-To-Join")).toBe("how-to-join");
		expect(isValidPageSlug("rules2")).toBe(true);
	});

	test.each([
		["empty", ""],
		["path separator", "a/b"],
		["parent folder", ".."],
		["dot", "robots.txt"],
		["underscore", "_alchemy"],
		["double hyphen", "a--b"],
		["leading hyphen", "-a"],
		["too long", "a".repeat(49)],
		["percent escape", "a%2fb"],
	])("refuses %s", (_name, slug) => {
		expect(isValidPageSlug(slug)).toBe(false);
	});

	test("refuses the paths the public site serves itself", () => {
		expect(isValidPageSlug("files")).toBe(false);
		expect(isValidPageSlug("internal")).toBe(false);
	});

	test("makes a slug from a title and gives up on titles with nothing usable", () => {
		expect(slugFromTitle("Server Rules!")).toBe("server-rules");
		expect(slugFromTitle("  Wie man beitritt (2026)  ")).toBe(
			"wie-man-beitritt-2026"
		);
		expect(slugFromTitle("日本語")).toBeNull();
		expect(slugFromTitle("Files")).toBeNull();
	});

	test("the home page is served at the root", () => {
		expect(sitePagePath(SITE_HOME_SLUG)).toBe("/");
		expect(sitePagePath("rules")).toBe("/rules");
	});
});

describe("page input", () => {
	test("a new page needs a title and starts with empty text, shown in the nav", () => {
		expect(CreateSitePageInputSchema.parse({ title: " Rules " })).toEqual({
			body: "",
			inNav: true,
			title: "Rules",
		});
		expect(CreateSitePageInputSchema.safeParse({ title: " " }).success).toBe(
			false
		);
	});

	test("the body is capped", () => {
		expect(
			SitePageBodySchema.safeParse("a".repeat(SITE_PAGE_BODY_MAX_CHARS)).success
		).toBe(true);
		expect(
			SitePageBodySchema.safeParse("a".repeat(SITE_PAGE_BODY_MAX_CHARS + 1))
				.success
		).toBe(false);
	});

	test("the body keeps tabs and line breaks and refuses other control characters", () => {
		expect(SitePageBodySchema.safeParse("a\n\tb\r\nc").success).toBe(true);
		expect(SitePageBodySchema.safeParse("a\u0000b").success).toBe(false);
		expect(SitePageBodySchema.safeParse("a\u001bb").success).toBe(false);
	});

	test("a title cannot hold a line break", () => {
		expect(
			UpdateSitePageInputSchema.safeParse({ title: "Rules\nX-Injected: 1" })
				.success
		).toBe(false);
	});

	test("an update may change one field alone", () => {
		expect(UpdateSitePageInputSchema.parse({ inNav: false })).toEqual({
			inNav: false,
		});
	});
});

describe("site input", () => {
	test("create needs a valid label and a title", () => {
		expect(
			CreateSiteInputSchema.safeParse({ label: "red-rock", title: "Red Rock" })
				.success
		).toBe(true);
		expect(
			CreateSiteInputSchema.safeParse({ label: "www", title: "Red Rock" })
				.success
		).toBe(false);
		expect(
			CreateSiteInputSchema.safeParse({ label: "red-rock", title: "" }).success
		).toBe(false);
	});

	test.each([
		"red",
		"#fff",
		"#12345g",
		"#4f46e5; background: url(https://evil.example)",
		"url(x)",
		"#4f46e5}body{display:none",
	])("the accent colour refuses %s", (accent) => {
		expect(SiteAccentSchema.safeParse(accent).success).toBe(false);
	});

	test("the accent colour is a lowercase hex colour", () => {
		expect(SiteAccentSchema.parse("#4F46E5")).toBe("#4f46e5");
	});
});

describe("blocks", () => {
	test("only the fixed block names are blocks", () => {
		expect(isSiteBlockName("callout")).toBe(true);
		expect(isSiteBlockName("server-status")).toBe(true);
		expect(isSiteBlockName("script")).toBe(false);
		expect(isSiteBlockName("iframe")).toBe(false);
		// Unreleased: not a block until it is built.
		expect(isSiteBlockName("ban-list")).toBe(false);
	});
});

describe("file names", () => {
	test("keeps a plain name", () => {
		expect(safeSiteFileName("de_dust2.bsp.bz2")).toBe("de_dust2.bsp.bz2");
	});

	test.each([
		["a Windows path", "C:\\Users\\me\\map.zip", "map.zip"],
		["a POSIX path", "/etc/passwd", "passwd"],
		["parent folders", "../../secret.txt", "secret.txt"],
		["spaces and brackets", "my map (final).zip", "my-map-final-.zip"],
		["a dotfile", ".htaccess", "htaccess"],
		["dot runs", "a..b...c.txt", "a.b.c.txt"],
		["a trailing dot", "map.zip.", "map.zip"],
		["a line break", "a\r\nb.txt", "a-b.txt"],
		["a null byte", "a\u0000.png", "a-.png"],
	])("reduces %s to one safe segment", (_name, raw, expected) => {
		expect(safeSiteFileName(raw)).toBe(expected);
	});

	test.each(["", "..", "...", "///", "日本語"])("gives up on %p", (raw) => {
		expect(safeSiteFileName(raw)).toBeNull();
	});

	test("cuts an over long name to the limit", () => {
		const name = safeSiteFileName(`${"a".repeat(300)}.zip`);
		expect(name).not.toBeNull();
		expect((name as string).length).toBeLessThanOrEqual(120);
	});

	test.each([
		"../a.png",
		"a/b.png",
		"a\\b.png",
		".env",
		"a..png",
		"a.png.",
		"a b.png",
		"a%2fb.png",
		"",
	])("the stored name check refuses %p", (name) => {
		expect(isValidSiteFileName(name)).toBe(false);
	});
});

describe("file delivery", () => {
	test.each([
		["logo.png", "image/png"],
		["photo.JPG", "image/jpeg"],
		["photo.jpeg", "image/jpeg"],
		["anim.gif", "image/gif"],
		["shot.webp", "image/webp"],
		["shot.avif", "image/avif"],
	])("%s is an inline image", (name, contentType) => {
		expect(siteFileDelivery(name)).toEqual({
			contentType,
			inline: true,
			kind: "image",
		});
	});

	test.each([
		"logo.svg",
		"index.html",
		"page.htm",
		"app.js",
		"style.css",
		"doc.xml",
		"map.bsp",
		"pack.zip",
		"notes.txt",
		"noextension",
		"image.png.html",
		"x.xhtml",
		"x.mjs",
		"x.pdf",
	])("%s is only ever a download", (name) => {
		expect(siteFileDelivery(name)).toEqual({
			contentType: "application/octet-stream",
			inline: false,
			kind: "download",
		});
	});

	test("the public path encodes the name", () => {
		expect(siteFilePath("my-map.zip")).toBe("/files/my-map.zip");
	});
});
