import { describe, expect, test } from "bun:test";

import {
	BRAND_ENV_SUFFIXES,
	BrandConfigError,
	BrandSchema,
	brandEnvName,
	brandFromEnv,
	DEFAULT_BRAND,
	isUpstreamBrand,
	SERVER_BRAND_ENV_PREFIX,
	UPSTREAM_REPO_URL,
	WEB_BRAND_ENV_PREFIX,
} from "./branding";

describe("brand defaults", () => {
	test("equal today's Alchemy values", () => {
		expect(DEFAULT_BRAND).toEqual({
			accentColor: null,
			emailSenderName: null,
			faviconUrl: "/favicon.ico",
			legalCompanyName: null,
			logoDarkUrl: null,
			logoUrl: null,
			name: "Alchemy",
			poweredBy: true,
			primaryColor: null,
			privacyUrl: null,
			shortName: "Alchemy",
			sourceUrl: UPSTREAM_REPO_URL,
			supportEmail: null,
			supportUrl: null,
			termsUrl: null,
		});
		expect(BrandSchema.parse(DEFAULT_BRAND)).toEqual(DEFAULT_BRAND);
		expect(isUpstreamBrand(DEFAULT_BRAND)).toBe(true);
	});

	test("an empty env, or blank values, give the defaults", () => {
		expect(brandFromEnv({}, SERVER_BRAND_ENV_PREFIX)).toEqual(DEFAULT_BRAND);
		expect(brandFromEnv({}, WEB_BRAND_ENV_PREFIX)).toEqual(DEFAULT_BRAND);
		expect(
			brandFromEnv(
				{ BRAND_NAME: "  ", BRAND_POWERED_BY: "", BRAND_SHORT_NAME: undefined },
				SERVER_BRAND_ENV_PREFIX
			)
		).toEqual(DEFAULT_BRAND);
	});

	test("every field has an env name", () => {
		expect(Object.keys(BRAND_ENV_SUFFIXES).sort()).toEqual(
			Object.keys(DEFAULT_BRAND).sort()
		);
		expect(brandEnvName("name", SERVER_BRAND_ENV_PREFIX)).toBe("BRAND_NAME");
		expect(brandEnvName("logoDarkUrl", WEB_BRAND_ENV_PREFIX)).toBe(
			"NEXT_PUBLIC_BRAND_LOGO_DARK_URL"
		);
	});
});

describe("brand from env", () => {
	test("applies every override", () => {
		const brand = brandFromEnv(
			{
				NEXT_PUBLIC_BRAND_ACCENT_COLOR: "oklch(0.7 0.15 60)",
				NEXT_PUBLIC_BRAND_EMAIL_SENDER_NAME: "Acme Support",
				NEXT_PUBLIC_BRAND_FAVICON_URL: "https://cdn.example.com/acme.png",
				NEXT_PUBLIC_BRAND_LEGAL_COMPANY_NAME: "Acme Ltd",
				NEXT_PUBLIC_BRAND_LOGO_DARK_URL: "/brand/logo-dark.svg",
				NEXT_PUBLIC_BRAND_LOGO_URL: "/brand/logo.svg",
				NEXT_PUBLIC_BRAND_NAME: "Acme Hosting",
				NEXT_PUBLIC_BRAND_POWERED_BY: "false",
				NEXT_PUBLIC_BRAND_PRIMARY_COLOR: "#2563EB",
				NEXT_PUBLIC_BRAND_PRIVACY_URL: "https://acme.example.com/privacy",
				NEXT_PUBLIC_BRAND_SHORT_NAME: "Acme",
				NEXT_PUBLIC_BRAND_SOURCE_URL: "https://git.example.com/acme/panel",
				NEXT_PUBLIC_BRAND_SUPPORT_EMAIL: "help@acme.example.com",
				NEXT_PUBLIC_BRAND_SUPPORT_URL: "https://acme.example.com/help",
				NEXT_PUBLIC_BRAND_TERMS_URL: "https://acme.example.com/terms",
			},
			WEB_BRAND_ENV_PREFIX
		);
		expect(brand).toEqual({
			accentColor: "oklch(0.7 0.15 60)",
			emailSenderName: "Acme Support",
			faviconUrl: "https://cdn.example.com/acme.png",
			legalCompanyName: "Acme Ltd",
			logoDarkUrl: "/brand/logo-dark.svg",
			logoUrl: "/brand/logo.svg",
			name: "Acme Hosting",
			poweredBy: false,
			primaryColor: "#2563EB",
			privacyUrl: "https://acme.example.com/privacy",
			shortName: "Acme",
			sourceUrl: "https://git.example.com/acme/panel",
			supportEmail: "help@acme.example.com",
			supportUrl: "https://acme.example.com/help",
			termsUrl: "https://acme.example.com/terms",
		});
		expect(isUpstreamBrand(brand)).toBe(false);
	});

	test("reads only its own prefix", () => {
		const brand = brandFromEnv(
			{ BRAND_NAME: "Server Name", NEXT_PUBLIC_BRAND_NAME: "Web Name" },
			SERVER_BRAND_ENV_PREFIX
		);
		expect(brand.name).toBe("Server Name");
	});

	test("the short name follows a set name unless set itself", () => {
		expect(
			brandFromEnv({ BRAND_NAME: "Acme Hosting" }, SERVER_BRAND_ENV_PREFIX)
				.shortName
		).toBe("Acme Hosting");
		expect(
			brandFromEnv(
				{ BRAND_NAME: "Acme Hosting", BRAND_SHORT_NAME: "Acme" },
				SERVER_BRAND_ENV_PREFIX
			).shortName
		).toBe("Acme");
	});

	test("powered-by accepts varlock booleans and common words", () => {
		for (const [value, expected] of [
			[false, false],
			[true, true],
			["0", false],
			["no", false],
			["TRUE", true],
			["1", true],
		] as const) {
			expect(
				brandFromEnv({ BRAND_POWERED_BY: value }, SERVER_BRAND_ENV_PREFIX)
					.poweredBy
			).toBe(expected);
		}
	});

	test("trims values", () => {
		expect(
			brandFromEnv({ BRAND_NAME: "  Acme  " }, SERVER_BRAND_ENV_PREFIX).name
		).toBe("Acme");
	});
});

describe("invalid brand env", () => {
	const fails = (env: Record<string, unknown>): string => {
		try {
			brandFromEnv(env, SERVER_BRAND_ENV_PREFIX);
		} catch (error) {
			expect(error).toBeInstanceOf(BrandConfigError);
			return (error as Error).message;
		}
		throw new Error("expected a BrandConfigError");
	};

	test("rejects a colour that could escape the CSS variable", () => {
		for (const value of [
			"red; background: url(x)",
			"#12345",
			"blue",
			"rgb(1 2 3)) }",
			"oklch(0.5 0.1 200); --x: 1",
		]) {
			expect(fails({ BRAND_PRIMARY_COLOR: value })).toContain(
				"BRAND_PRIMARY_COLOR must be a CSS colour"
			);
		}
	});

	test("accepts the usual colour notations", () => {
		for (const value of [
			"#fff",
			"#ffff",
			"#2563eb",
			"#2563ebcc",
			"rgb(37 99 235)",
			"rgba(37, 99, 235, 0.5)",
			"hsl(220deg 83% 53%)",
			"oklch(0.55 0.22 263 / 90%)",
		]) {
			expect(
				brandFromEnv({ BRAND_ACCENT_COLOR: value }, SERVER_BRAND_ENV_PREFIX)
					.accentColor
			).toBe(value);
		}
	});

	test("rejects unsafe or malformed URLs", () => {
		for (const value of [
			"javascript:alert(1)",
			"//evil.example.com/logo.png",
			"/\\evil.example.com/logo.png",
			"/\t/evil.example.com/logo.png",
			"ftp://example.com/logo.png",
			"logo.png",
			"https://",
		]) {
			expect(fails({ BRAND_LOGO_URL: value })).toContain(
				"BRAND_LOGO_URL must be an https:// address or a path starting with /"
			);
		}
	});

	test("rejects names with markup, and over-long names", () => {
		expect(fails({ BRAND_NAME: "<b>Acme</b>" })).toContain(
			"BRAND_NAME must be 1 to 60 characters"
		);
		expect(fails({ BRAND_NAME: "Acme\u0007Hosting" })).toContain(
			"BRAND_NAME must be 1 to 60 characters"
		);
		expect(fails({ BRAND_SHORT_NAME: "x".repeat(31) })).toContain(
			"BRAND_SHORT_NAME must be 1 to 30 characters"
		);
	});

	test("rejects a bad email and a bad flag", () => {
		expect(fails({ BRAND_SUPPORT_EMAIL: "not-an-email" })).toContain(
			"BRAND_SUPPORT_EMAIL must be an email address"
		);
		expect(fails({ BRAND_POWERED_BY: "maybe" })).toBe(
			'BRAND_POWERED_BY must be true or false (got "maybe")'
		);
	});

	test("names every bad variable in one plain message", () => {
		const message = fails({
			BRAND_PRIMARY_COLOR: "nope",
			BRAND_TERMS_URL: "nope",
		});
		expect(message).toStartWith("Brand settings are not valid: ");
		expect(message).toContain("BRAND_PRIMARY_COLOR");
		expect(message).toContain("BRAND_TERMS_URL");
	});

	test("web errors name the NEXT_PUBLIC_ variable", () => {
		expect(() =>
			brandFromEnv(
				{ NEXT_PUBLIC_BRAND_ACCENT_COLOR: "nope" },
				WEB_BRAND_ENV_PREFIX
			)
		).toThrow("NEXT_PUBLIC_BRAND_ACCENT_COLOR must be a CSS colour");
	});
});
