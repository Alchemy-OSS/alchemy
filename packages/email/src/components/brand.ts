/**
 * Who an email comes from. Alchemy is white-label (`BRAND_*` in the API), so
 * the name, logo and site are inputs, with Alchemy's own as the default.
 */
export interface EmailBrand {
	/**
	 * Absolute https URL of a wide logo for dark backgrounds (white ink);
	 * null keeps `logoUrl` on a white chip in dark mode.
	 */
	logoDarkUrl: string | null;
	/** Absolute https URL of a wide logo on a light background; null = text wordmark. */
	logoUrl: string | null;
	/** Product name in copy, subjects and the footer. */
	name: string;
	/** Support page or mailto link in the footer; null = none. */
	supportUrl: string | null;
	/** Public site origin, e.g. https://alchemy.titan.tf. */
	webUrl: string;
}

export const ALCHEMY_WEB_URL = "https://alchemy.titan.tf";
/** The site serves its brand kit under /brand (apps/web/public/brand). */
const LOGO_PATH = "/brand/alchemy-logo-black.png";
/** The same logo in white, for dark mode. */
const LOGO_DARK_PATH = "/brand/alchemy-logo-white.png";
const TRAILING_SLASHES = /\/+$/;
const HTTPS_URL = /^https:\/\//i;

export const DEFAULT_EMAIL_BRAND: Readonly<EmailBrand> = Object.freeze({
	logoDarkUrl: `${ALCHEMY_WEB_URL}${LOGO_DARK_PATH}`,
	logoUrl: `${ALCHEMY_WEB_URL}${LOGO_PATH}`,
	name: "Alchemy",
	supportUrl: `${ALCHEMY_WEB_URL}/support`,
	webUrl: ALCHEMY_WEB_URL,
});

export interface EmailBrandInput {
	/** BRAND_LOGO_DARK_URL as set; only used next to a custom `logoUrl`. */
	logoDarkUrl?: string | null;
	/** BRAND_LOGO_URL as set; a site path is resolved against `webUrl`. */
	logoUrl?: string | null;
	/** BRAND_NAME. */
	name: string;
	/** BRAND_SUPPORT_URL; null = the site's /support page. */
	supportUrl?: string | null;
	/** True for the upstream Alchemy brand (its logo ships with the site). */
	upstream: boolean;
	/** PUBLIC_WEB_URL. */
	webUrl: string;
}

function absolute(url: string, webUrl: string): string | null {
	const resolved = url.startsWith("/") ? `${webUrl}${url}` : url;
	return HTTPS_URL.test(resolved) ? resolved : null;
}

/**
 * The email brand of a deployment. A custom logo is used when it resolves to
 * an https URL; the upstream brand uses the logos the site serves (black,
 * and white for dark mode); any other brand without a logo gets a text
 * wordmark.
 */
export function resolveEmailBrand(input: EmailBrandInput): EmailBrand {
	const webUrl = input.webUrl.replace(TRAILING_SLASHES, "");
	let logoUrl: string | null = null;
	let logoDarkUrl: string | null = null;
	if (input.logoUrl) {
		logoUrl = absolute(input.logoUrl, webUrl);
		logoDarkUrl =
			logoUrl && input.logoDarkUrl ? absolute(input.logoDarkUrl, webUrl) : null;
	} else if (input.upstream) {
		logoUrl = absolute(LOGO_PATH, webUrl);
		logoDarkUrl = absolute(LOGO_DARK_PATH, webUrl);
	}
	return {
		logoDarkUrl,
		logoUrl,
		name: input.name,
		supportUrl: input.supportUrl
			? absolute(input.supportUrl, webUrl)
			: absolute("/support", webUrl),
		webUrl,
	};
}
