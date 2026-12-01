import { describe, expect, test } from "bun:test";
import {
	BrandConfigError,
	DEFAULT_BRAND,
	UPSTREAM_REPO_URL,
} from "@alchemy/shared/branding";

import { supportChannels } from "../support";
import {
	BRAND,
	brandCopyrightHolder,
	brandFooterCredits,
	brandIconType,
	brandLegalHref,
	brandLogoSources,
	brandSupportHref,
	brandThemeStyle,
	webBrandFromEnv,
} from ".";

describe("web brand", () => {
	test("with no NEXT_PUBLIC_BRAND_* set it is the Alchemy default", () => {
		expect(BRAND).toEqual(DEFAULT_BRAND);
		expect(webBrandFromEnv({})).toEqual(DEFAULT_BRAND);
	});

	test("applies NEXT_PUBLIC_BRAND_* overrides", () => {
		const brand = webBrandFromEnv({
			NEXT_PUBLIC_BRAND_NAME: "Acme Hosting",
			NEXT_PUBLIC_BRAND_POWERED_BY: "false",
			NEXT_PUBLIC_BRAND_PRIMARY_COLOR: "#2563eb",
		});
		expect(brand.name).toBe("Acme Hosting");
		expect(brand.shortName).toBe("Acme Hosting");
		expect(brand.poweredBy).toBe(false);
		expect(brand.primaryColor).toBe("#2563eb");
	});

	test("rejects invalid values with the variable's name", () => {
		expect(() =>
			webBrandFromEnv({ NEXT_PUBLIC_BRAND_LOGO_URL: "javascript:alert(1)" })
		).toThrow(BrandConfigError);
		expect(() =>
			webBrandFromEnv({ NEXT_PUBLIC_BRAND_PRIMARY_COLOR: "red;}" })
		).toThrow("NEXT_PUBLIC_BRAND_PRIMARY_COLOR must be a CSS colour");
	});
});

describe("theme colours", () => {
	test("no colour set leaves the theme alone (no style attribute)", () => {
		expect(brandThemeStyle(DEFAULT_BRAND)).toBeUndefined();
	});

	test("colours override the existing theme variables only", () => {
		expect(
			brandThemeStyle({ accentColor: "#f97316", primaryColor: "#2563eb" })
		).toEqual({
			"--accent": "#f97316",
			"--primary": "#2563eb",
			"--sidebar-accent": "#f97316",
			"--sidebar-primary": "#2563eb",
		} as never);
		expect(
			brandThemeStyle({ accentColor: null, primaryColor: "#2563eb" })
		).toEqual({
			"--primary": "#2563eb",
			"--sidebar-primary": "#2563eb",
		} as never);
	});
});

describe("logo, links and copyright", () => {
	test("the built-in mark stays without a logo URL", () => {
		expect(brandLogoSources(DEFAULT_BRAND)).toBeNull();
	});

	test("one logo serves both themes; a dark logo is used in dark mode", () => {
		expect(
			brandLogoSources({ logoDarkUrl: null, logoUrl: "/brand/logo.svg" })
		).toEqual({ dark: "/brand/logo.svg", light: "/brand/logo.svg" });
		expect(
			brandLogoSources({
				logoDarkUrl: "/brand/dark.svg",
				logoUrl: "/brand/logo.svg",
			})
		).toEqual({ dark: "/brand/dark.svg", light: "/brand/logo.svg" });
		expect(
			brandLogoSources({ logoDarkUrl: "/brand/dark.svg", logoUrl: null })
		).toEqual({ dark: "/brand/dark.svg", light: "/brand/dark.svg" });
	});

	test("legal and support links default to the built-in pages", () => {
		expect<string>(brandLegalHref(DEFAULT_BRAND, "terms")).toBe("/legal/terms");
		expect<string>(brandLegalHref(DEFAULT_BRAND, "privacy")).toBe(
			"/legal/privacy"
		);
		expect<string>(brandLegalHref(DEFAULT_BRAND, "refunds")).toBe(
			"/legal/refunds"
		);
		expect<string>(brandSupportHref(DEFAULT_BRAND)).toBe("/support");
	});

	test("a brand's own terms, privacy and support URLs replace them", () => {
		const own = {
			privacyUrl: "https://acme.example.com/privacy",
			supportUrl: "https://acme.example.com/help",
			termsUrl: "https://acme.example.com/terms",
		};
		expect<string>(brandLegalHref(own, "terms")).toBe(own.termsUrl);
		expect<string>(brandLegalHref(own, "privacy")).toBe(own.privacyUrl);
		expect<string>(brandLegalHref(own, "acceptable-use")).toBe(
			"/legal/acceptable-use"
		);
		expect<string>(brandSupportHref(own)).toBe(own.supportUrl);
	});

	test("the copyright holder is the product name unless a company is set", () => {
		expect(brandCopyrightHolder(DEFAULT_BRAND)).toBe("Alchemy");
		expect(
			brandCopyrightHolder({ legalCompanyName: "Acme Ltd", name: "Acme" })
		).toBe("Acme Ltd");
	});

	test("icon types follow the favicon's extension", () => {
		expect(brandIconType("/favicon.ico")).toBe("image/x-icon");
		expect(brandIconType("https://cdn.example.com/a.PNG?v=2")).toBe(
			"image/png"
		);
		expect(brandIconType("/brand/icon.svg")).toBe("image/svg+xml");
		expect(brandIconType("/brand/icon")).toBeUndefined();
	});

	test("the brand's support email is the fallback when the API has none", () => {
		expect(supportChannels({}).email).toBeNull();
		expect(supportChannels({ supportEmail: "help@x.test" }).email).toBe(
			"help@x.test"
		);
	});
});

describe("footer switch", () => {
	const acme = { ...DEFAULT_BRAND, name: "Acme Hosting" };

	test("the AGPL notice and source link stay in every case", () => {
		for (const brand of [
			DEFAULT_BRAND,
			acme,
			{ ...acme, poweredBy: false },
			{ ...acme, poweredBy: false, sourceUrl: "https://git.acme.test/p" },
		]) {
			const { licence } = brandFooterCredits(brand);
			expect(licence.label).toBe("Source code (AGPL-3.0)");
			expect(licence.href).toBe(brand.sourceUrl);
		}
	});

	test("Powered by Alchemy shows for another brand with the switch on", () => {
		expect(brandFooterCredits(acme).poweredBy).toEqual({
			href: UPSTREAM_REPO_URL,
			label: "Powered by Alchemy",
		});
	});

	test("the switch off hides it", () => {
		expect(
			brandFooterCredits({ ...acme, poweredBy: false }).poweredBy
		).toBeNull();
	});

	test("the stock Alchemy brand does not credit itself", () => {
		expect(brandFooterCredits(DEFAULT_BRAND).poweredBy).toBeNull();
	});
});
