import { SITE_CSS_PATH, siteCss } from "./theme";

/**
 * The HTML page around a rendered page body. Every value that comes from
 * a customer (titles, tagline, nav labels) goes through `Bun.escapeHTML`;
 * the body is the output of `renderPage` and is placed as it is.
 */

export interface SiteFooter {
	/** The platform's own web address for the "Hosted on" link; null shows plain text. */
	platformUrl: string | null;
	/** Where "Report this site" leads (a `mailto:` or a support page); null hides the link. */
	reportHref: string | null;
}

export interface SiteNavEntry {
	current: boolean;
	path: string;
	title: string;
}

export interface SiteDocumentInput {
	accent: string;
	/** Rendered page body (from `renderPage`). */
	bodyHtml: string;
	/** Full address of the page for `rel="canonical"`; null leaves it out. */
	canonical: string | null;
	footer: SiteFooter;
	nav: readonly SiteNavEntry[];
	pageTitle: string;
	/**
	 * Preview in the panel: the stylesheet is put into the document and a
	 * policy `meta` tag stands in for the response headers, because the
	 * document is shown from a string inside a sandboxed frame. `baseHref`
	 * (the site's own address) lets uploaded images load.
	 */
	preview?: { baseHref: string | null };
	siteTitle: string;
	tagline: string;
}

const esc = (value: string): string => Bun.escapeHTML(value);

/** Name shown in the footer of every site. */
export const PLATFORM_NAME = "Alchemy";

/** Content-Security-Policy of a preview document (inline stylesheet, images only from the site). */
export function previewPolicy(baseHref: string | null): string {
	let images = "'none'";
	if (baseHref) {
		try {
			images = new URL(baseHref).origin;
		} catch {
			images = "'none'";
		}
	}
	return `default-src 'none'; style-src 'unsafe-inline'; img-src ${images}; form-action 'none'`;
}

function footerHtml(footer: SiteFooter): string {
	const hosted = footer.platformUrl
		? `Hosted on <a href="${esc(footer.platformUrl)}" rel="noopener">${PLATFORM_NAME}</a>`
		: `Hosted on ${PLATFORM_NAME}`;
	const report = footer.reportHref
		? `<a href="${esc(footer.reportHref)}" rel="nofollow noopener">Report this site</a>`
		: "";
	return `<footer class="foot"><span>${hosted}</span>${report}</footer>`;
}

function navHtml(nav: readonly SiteNavEntry[]): string {
	if (nav.length < 2) {
		return "";
	}
	const links = nav
		.map(
			(entry) =>
				`<a href="${esc(entry.path)}"${entry.current ? ' aria-current="page"' : ""}>${esc(entry.title)}</a>`
		)
		.join("");
	return `<nav aria-label="Pages">${links}</nav>`;
}

function headStyle(input: SiteDocumentInput): string {
	if (!input.preview) {
		return `<link rel="stylesheet" href="${SITE_CSS_PATH}">`;
	}
	const base = input.preview.baseHref
		? `<base href="${esc(input.preview.baseHref)}">`
		: "";
	return `<meta http-equiv="Content-Security-Policy" content="${esc(previewPolicy(input.preview.baseHref))}">${base}<style>${siteCss(input.accent)}</style>`;
}

/** A whole page of a site. */
export function renderSiteDocument(input: SiteDocumentInput): string {
	const title =
		input.pageTitle === input.siteTitle
			? input.siteTitle
			: `${input.pageTitle} | ${input.siteTitle}`;
	const tagline = input.tagline
		? `<p class="tagline">${esc(input.tagline)}</p>`
		: "";
	const description = input.tagline
		? `<meta name="description" content="${esc(input.tagline)}">`
		: "";
	const canonical = input.canonical
		? `<link rel="canonical" href="${esc(input.canonical)}">`
		: "";
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${esc(title)}</title>
${description}${canonical}${headStyle(input)}
</head>
<body>
<header class="top"><a class="brand" href="/">${esc(input.siteTitle)}</a>${navHtml(input.nav)}${tagline}</header>
<main>
${input.bodyHtml}</main>
${footerHtml(input.footer)}
</body>
</html>
`;
}

/**
 * The page of a site an operator took offline (HTTP 451). It shows no
 * customer text at all, only the platform's own words.
 */
export function renderTakedownDocument(footer: SiteFooter): string {
	const contact = footer.platformUrl
		? ` <a href="${esc(footer.platformUrl)}" rel="noopener">${PLATFORM_NAME}</a>`
		: ` ${PLATFORM_NAME}`;
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Site not available</title>
</head>
<body>
<h1>This site is not available</h1>
<p>It was taken offline by${contact}.</p>
</body>
</html>
`;
}

/**
 * Where "Report this site" leads: a mail to the platform's support address
 * with the site's host in the subject, else the platform's support page,
 * else nothing.
 */
export function reportHref(options: {
	host: string;
	publicWebUrl: string | null;
	supportEmail: string | null;
}): string | null {
	if (options.supportEmail) {
		return `mailto:${encodeURIComponent(options.supportEmail).replaceAll("%40", "@")}?subject=${encodeURIComponent(`Report site ${options.host}`)}`;
	}
	return options.publicWebUrl ? `${options.publicWebUrl}/support` : null;
}
