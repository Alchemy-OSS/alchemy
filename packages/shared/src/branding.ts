import { z } from "zod";

/**
 * White-label phase 1: the brand layer. The product name, logo, colours and
 * support and legal links are configuration, not code. Self-hosters set them
 * from env: `BRAND_*` in the API (`apps/server/.env.schema`) and
 * `NEXT_PUBLIC_BRAND_*` in the web app (`apps/web/.env.schema`). With no
 * variable set, {@link DEFAULT_BRAND} applies and nothing visible changes.
 *
 * A `null` value means "keep what the product does today": the built-in
 * triangle mark instead of a logo image, the theme's own colours, the
 * built-in support and legal pages, the sender name written in EMAIL_FROM.
 *
 * Per-brand (reseller) branding by host is phase 2 and not built here.
 */

/** The upstream project, credited by the "Powered by Alchemy" footer link. */
export const UPSTREAM_NAME = "Alchemy";
/** Public repository of the upstream project (AGPL source). */
export const UPSTREAM_REPO_URL = "https://github.com/Alchemy-OSS/alchemy";

const DELETE_CHAR_CODE = 127;
const FIRST_PRINTABLE_CHAR_CODE = 32;
const CONTROL_CHARACTERS = {
	test: (value: string): boolean =>
		[...value].some((char) => {
			const code = char.charCodeAt(0);
			return code < FIRST_PRINTABLE_CHAR_CODE || code === DELETE_CHAR_CODE;
		}),
};
const MARKUP_CHARACTERS = /[<>{}]/;
/**
 * CSS colours we accept: hex, or a colour function with plain numbers,
 * units and separators inside. No `;`, `{`, `}` or nested `(` can appear,
 * so a value can never break out of the custom property it is written to.
 */
const CSS_COLOR =
	/^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([0-9a-z.%\s,/+-]*\))$/i;
const OTHER_SITE = /^\/[/\\]/;
const HTTP_URL = /^https?:\/\//i;
const TRUE_WORDS = new Set(["1", "true", "yes", "on"]);
const FALSE_WORDS = new Set(["0", "false", "no", "off"]);

const displayName = (max: number) =>
	z
		.string()
		.trim()
		.min(1)
		.max(max)
		.refine(
			(value) =>
				!(CONTROL_CHARACTERS.test(value) || MARKUP_CHARACTERS.test(value))
		);

/** An absolute http(s) URL or a path on this site (`/brand/logo.svg`). */
const siteUrl = z
	.string()
	.trim()
	.max(2048)
	.refine((value) => {
		if (value.startsWith("/")) {
			// Browsers read `/\` like `//`: another site, not a path here.
			return !(OTHER_SITE.test(value) || CONTROL_CHARACTERS.test(value));
		}
		if (!HTTP_URL.test(value)) {
			return false;
		}
		return URL.canParse(value);
	});

const cssColor = z.string().trim().regex(CSS_COLOR);

export const BrandSchema = z.object({
	/** Accent colour (theme `--accent`); null keeps the theme's own. */
	accentColor: cssColor.nullable(),
	/** Display name of email senders; null keeps the name in EMAIL_FROM. */
	emailSenderName: displayName(100).nullable(),
	faviconUrl: siteUrl,
	/** Footer copyright holder; null shows the product name, as today. */
	legalCompanyName: displayName(120).nullable(),
	/** Logo for dark mode; null uses `logoUrl` (or the built-in mark). */
	logoDarkUrl: siteUrl.nullable(),
	/** Logo image in place of the built-in triangle mark; null keeps the mark. */
	logoUrl: siteUrl.nullable(),
	/** Full product name, e.g. in emails and page metadata. */
	name: displayName(60),
	/** Show "Powered by Alchemy" in the footer. */
	poweredBy: z.boolean(),
	/** Primary colour (theme `--primary`); null keeps the theme's own. */
	primaryColor: cssColor.nullable(),
	/** Privacy policy; null links the built-in `/legal/privacy` page. */
	privacyUrl: siteUrl.nullable(),
	/** Short name: logo text, page title suffix, app short name. */
	shortName: displayName(30),
	/**
	 * Source code of the running version, linked next to the AGPL notice.
	 * A modified version offered as a service must link its own source
	 * (AGPL section 13), so self-hosters who change the code set this.
	 */
	sourceUrl: siteUrl,
	/** Support address used when the API publishes none; null = none. */
	supportEmail: z.string().trim().max(254).pipe(z.email()).nullable(),
	/** Support page; null links the built-in `/support` page. */
	supportUrl: siteUrl.nullable(),
	/** Terms of service; null links the built-in `/legal/terms` page. */
	termsUrl: siteUrl.nullable(),
});
export type Brand = z.infer<typeof BrandSchema>;

/** Today's Alchemy values: with no env set the product looks exactly as before. */
export const DEFAULT_BRAND: Readonly<Brand> = Object.freeze({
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

/** Env variable suffix of each field (`BRAND_` or `NEXT_PUBLIC_BRAND_` in front). */
export const BRAND_ENV_SUFFIXES: Readonly<Record<keyof Brand, string>> = {
	accentColor: "ACCENT_COLOR",
	emailSenderName: "EMAIL_SENDER_NAME",
	faviconUrl: "FAVICON_URL",
	legalCompanyName: "LEGAL_COMPANY_NAME",
	logoDarkUrl: "LOGO_DARK_URL",
	logoUrl: "LOGO_URL",
	name: "NAME",
	poweredBy: "POWERED_BY",
	primaryColor: "PRIMARY_COLOR",
	privacyUrl: "PRIVACY_URL",
	shortName: "SHORT_NAME",
	sourceUrl: "SOURCE_URL",
	supportEmail: "SUPPORT_EMAIL",
	supportUrl: "SUPPORT_URL",
	termsUrl: "TERMS_URL",
};

/** Prefix of the API's variables. */
export const SERVER_BRAND_ENV_PREFIX = "BRAND_";
/** Prefix of the web app's variables (inlined into the browser bundle). */
export const WEB_BRAND_ENV_PREFIX = "NEXT_PUBLIC_BRAND_";

export type BrandEnvPrefix =
	| typeof SERVER_BRAND_ENV_PREFIX
	| typeof WEB_BRAND_ENV_PREFIX;

/** Full env variable name of a field, e.g. `BRAND_NAME`. */
export function brandEnvName(
	field: keyof Brand,
	prefix: BrandEnvPrefix
): string {
	return `${prefix}${BRAND_ENV_SUFFIXES[field]}`;
}

/** Raised for an invalid brand variable; the message names the variable. */
export class BrandConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "BrandConfigError";
	}
}

/** A set env value as a trimmed string, or null when unset or blank. */
function envText(value: unknown): string | null {
	if (value === undefined || value === null) {
		return null;
	}
	const text = String(value).trim();
	return text === "" ? null : text;
}

function parseFlag(value: unknown, name: string): boolean | null {
	if (typeof value === "boolean") {
		return value;
	}
	const text = envText(value)?.toLowerCase() ?? null;
	if (text === null) {
		return null;
	}
	if (TRUE_WORDS.has(text)) {
		return true;
	}
	if (FALSE_WORDS.has(text)) {
		return false;
	}
	throw new BrandConfigError(
		`${name} must be true or false (got "${String(value)}")`
	);
}

/**
 * Build the brand from env variables. Unset or blank variables keep the
 * default; a set short name falls back to the set name, so changing only
 * BRAND_NAME never leaves "Alchemy" in page titles. Throws
 * {@link BrandConfigError} with a plain message naming every bad variable.
 */
export function brandFromEnv(
	env: Readonly<Record<string, unknown>>,
	prefix: BrandEnvPrefix
): Brand {
	const read = (field: keyof Brand): string | null =>
		envText(env[brandEnvName(field, prefix)]);
	const name = read("name");
	const candidate: Record<keyof Brand, unknown> = {
		accentColor: read("accentColor"),
		emailSenderName: read("emailSenderName"),
		faviconUrl: read("faviconUrl") ?? DEFAULT_BRAND.faviconUrl,
		legalCompanyName: read("legalCompanyName"),
		logoDarkUrl: read("logoDarkUrl"),
		logoUrl: read("logoUrl"),
		name: name ?? DEFAULT_BRAND.name,
		poweredBy:
			parseFlag(
				env[brandEnvName("poweredBy", prefix)],
				brandEnvName("poweredBy", prefix)
			) ?? DEFAULT_BRAND.poweredBy,
		primaryColor: read("primaryColor"),
		privacyUrl: read("privacyUrl"),
		shortName: read("shortName") ?? name ?? DEFAULT_BRAND.shortName,
		sourceUrl: read("sourceUrl") ?? DEFAULT_BRAND.sourceUrl,
		supportEmail: read("supportEmail"),
		supportUrl: read("supportUrl"),
		termsUrl: read("termsUrl"),
	};
	const parsed = BrandSchema.safeParse(candidate);
	if (parsed.success) {
		return parsed.data;
	}
	const fields = new Set(
		parsed.error.issues.map((issue) => issue.path[0] as keyof Brand)
	);
	const problems = [...fields].map(
		(field) => `${brandEnvName(field, prefix)} ${BRAND_RULES[field]}`
	);
	throw new BrandConfigError(
		`Brand settings are not valid: ${problems.join("; ")}.`
	);
}

const URL_RULE = "must be an https:// address or a path starting with /";
const COLOR_RULE = "must be a CSS colour such as #2563eb or oklch(0.6 0.2 250)";
const nameRule = (max: number) =>
	`must be 1 to ${max} characters, without < > { } or control characters`;

/** What each variable must look like, for the start-up error message. */
const BRAND_RULES: Readonly<Record<keyof Brand, string>> = {
	accentColor: COLOR_RULE,
	emailSenderName: nameRule(100),
	faviconUrl: URL_RULE,
	legalCompanyName: nameRule(120),
	logoDarkUrl: URL_RULE,
	logoUrl: URL_RULE,
	name: nameRule(60),
	poweredBy: "must be true or false",
	primaryColor: COLOR_RULE,
	privacyUrl: URL_RULE,
	shortName: nameRule(30),
	sourceUrl: URL_RULE,
	supportEmail: "must be an email address",
	supportUrl: URL_RULE,
	termsUrl: URL_RULE,
};

/** Whether `brand` is the stock Alchemy brand (by name). */
export function isUpstreamBrand(brand: Pick<Brand, "name">): boolean {
	return brand.name === DEFAULT_BRAND.name;
}
