import {
	type Brand,
	brandFromEnv,
	isUpstreamBrand,
	UPSTREAM_NAME,
	UPSTREAM_REPO_URL,
	WEB_BRAND_ENV_PREFIX,
} from "@alchemy/shared/branding";
import type { LegalDocumentId } from "@alchemy/shared/legal";
import type { Route } from "next";
import type { CSSProperties } from "react";

/**
 * The web app's brand (white-label phase 1), from the
 * `NEXT_PUBLIC_BRAND_*` variables in `apps/web/.env.schema`. Next inlines
 * each `process.env.NEXT_PUBLIC_*` read below at build time, so this works
 * in client components too. An invalid value throws here, which stops the
 * build or the first render with a message naming the variable.
 */

export type WebBrandEnv = Readonly<Record<string, string | undefined>>;

/** The brand of a `NEXT_PUBLIC_BRAND_*` env (pure, for tests). */
export function webBrandFromEnv(env: WebBrandEnv): Brand {
	return brandFromEnv(env, WEB_BRAND_ENV_PREFIX);
}

// Each read is spelled out: Next only inlines literal `process.env.NAME`.
export const BRAND: Brand = webBrandFromEnv({
	NEXT_PUBLIC_BRAND_ACCENT_COLOR: process.env.NEXT_PUBLIC_BRAND_ACCENT_COLOR,
	NEXT_PUBLIC_BRAND_FAVICON_URL: process.env.NEXT_PUBLIC_BRAND_FAVICON_URL,
	NEXT_PUBLIC_BRAND_LEGAL_COMPANY_NAME:
		process.env.NEXT_PUBLIC_BRAND_LEGAL_COMPANY_NAME,
	NEXT_PUBLIC_BRAND_LOGO_DARK_URL: process.env.NEXT_PUBLIC_BRAND_LOGO_DARK_URL,
	NEXT_PUBLIC_BRAND_LOGO_URL: process.env.NEXT_PUBLIC_BRAND_LOGO_URL,
	NEXT_PUBLIC_BRAND_NAME: process.env.NEXT_PUBLIC_BRAND_NAME,
	NEXT_PUBLIC_BRAND_POWERED_BY: process.env.NEXT_PUBLIC_BRAND_POWERED_BY,
	NEXT_PUBLIC_BRAND_PRIMARY_COLOR: process.env.NEXT_PUBLIC_BRAND_PRIMARY_COLOR,
	NEXT_PUBLIC_BRAND_PRIVACY_URL: process.env.NEXT_PUBLIC_BRAND_PRIVACY_URL,
	NEXT_PUBLIC_BRAND_SHORT_NAME: process.env.NEXT_PUBLIC_BRAND_SHORT_NAME,
	NEXT_PUBLIC_BRAND_SOURCE_URL: process.env.NEXT_PUBLIC_BRAND_SOURCE_URL,
	NEXT_PUBLIC_BRAND_SUPPORT_EMAIL: process.env.NEXT_PUBLIC_BRAND_SUPPORT_EMAIL,
	NEXT_PUBLIC_BRAND_SUPPORT_URL: process.env.NEXT_PUBLIC_BRAND_SUPPORT_URL,
	NEXT_PUBLIC_BRAND_TERMS_URL: process.env.NEXT_PUBLIC_BRAND_TERMS_URL,
});

/**
 * Brand colours as overrides of the existing theme variables, for the
 * `style` of `<html>`; undefined (no attribute at all) when none is set.
 */
export function brandThemeStyle(
	brand: Pick<Brand, "accentColor" | "primaryColor">
): CSSProperties | undefined {
	const vars: Record<string, string> = {};
	if (brand.accentColor) {
		vars["--accent"] = brand.accentColor;
		vars["--sidebar-accent"] = brand.accentColor;
	}
	if (brand.primaryColor) {
		vars["--primary"] = brand.primaryColor;
		vars["--sidebar-primary"] = brand.primaryColor;
	}
	return Object.keys(vars).length > 0 ? (vars as CSSProperties) : undefined;
}

/** Logo images for light and dark mode, or null for the built-in mark. */
export function brandLogoSources(
	brand: Pick<Brand, "logoDarkUrl" | "logoUrl">
): { dark: string; light: string } | null {
	const light = brand.logoUrl ?? brand.logoDarkUrl;
	if (!light) {
		return null;
	}
	return { dark: brand.logoDarkUrl ?? light, light };
}

/** Footer link of a legal page: the brand's own terms or privacy URL, else ours. */
export function brandLegalHref(
	brand: Pick<Brand, "privacyUrl" | "termsUrl">,
	doc: LegalDocumentId
): Route {
	const own =
		(doc === "terms" && brand.termsUrl) ||
		(doc === "privacy" && brand.privacyUrl) ||
		null;
	return (own ?? `/legal/${doc}`) as Route;
}

/** The support page: the brand's own URL, else the built-in `/support`. */
export function brandSupportHref(brand: Pick<Brand, "supportUrl">): Route {
	return (brand.supportUrl ?? "/support") as Route;
}

/** Name after the footer's copyright sign. */
export function brandCopyrightHolder(
	brand: Pick<Brand, "legalCompanyName" | "name">
): string {
	return brand.legalCompanyName ?? brand.name;
}

export interface FooterCredit {
	href: string;
	label: string;
}

export interface FooterCredits {
	/**
	 * Licence notice and source link. Always shown, whatever the brand: the
	 * code is AGPL-3.0, and section 13 requires offering every user of the
	 * service the source of the version they use. Do not make it optional.
	 */
	licence: FooterCredit;
	/** "Powered by Alchemy"; null when switched off or on the stock brand. */
	poweredBy: FooterCredit | null;
}

/**
 * Footer credits. "Powered by Alchemy" shows when `poweredBy` is on and the
 * brand is not Alchemy itself (on the stock brand it would credit itself,
 * and the footer stays as it was).
 */
export function brandFooterCredits(
	brand: Pick<Brand, "name" | "poweredBy" | "sourceUrl">
): FooterCredits {
	return {
		licence: { href: brand.sourceUrl, label: "Source code (AGPL-3.0)" },
		poweredBy:
			brand.poweredBy && !isUpstreamBrand(brand)
				? { href: UPSTREAM_REPO_URL, label: `Powered by ${UPSTREAM_NAME}` }
				: null,
	};
}

const ICON_TYPES: Readonly<Record<string, string>> = {
	ico: "image/x-icon",
	png: "image/png",
	svg: "image/svg+xml",
	webp: "image/webp",
};
const FILE_EXTENSION = /\.([a-z0-9]+)(?:[?#].*)?$/i;

/** MIME type of an icon URL by its extension (manifest `type`), if known. */
export function brandIconType(url: string): string | undefined {
	const extension = FILE_EXTENSION.exec(url)?.[1]?.toLowerCase();
	return extension ? ICON_TYPES[extension] : undefined;
}
