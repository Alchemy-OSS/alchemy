import { z } from "zod";

import {
	CustomDomainDtoSchema,
	CustomDomainHostSchema,
	SubdomainSchema,
} from "./domains";

/**
 * Community website add-on (catalog id {@link WEBSITE_ADDON_ID}): one small
 * site per paid game server. The owner writes Markdown pages and uploads
 * images and download files in the panel; the platform renders the pages
 * and serves them from its own host names (`<label>.<SITES_DNS_ZONE>` or a
 * verified custom domain), never from the panel or API host.
 *
 * Markdown and static files only. Raw HTML in a page is shown as text, and
 * an uploaded `.html`, `.js` or `.svg` file is only ever sent as a download.
 *
 *   GET    /api/servers/:id/site                          -> SiteResponse        [settings]
 *   GET    /api/servers/:id/site/address/:label/available -> SubdomainAvailability [settings]
 *   POST   /api/servers/:id/site    CreateSiteInput       -> SiteDto             [settings + billing]
 *   PATCH  /api/servers/:id/site    UpdateSiteInput       -> SiteDto             [settings]
 *   DELETE /api/servers/:id/site                          -> { ok }              [settings + billing]
 *   GET    /api/servers/:id/site/pages                    -> SitePagesResponse   [settings]
 *   POST   /api/servers/:id/site/pages  CreateSitePageInput -> SitePageDto       [settings]
 *   GET    /api/servers/:id/site/pages/:pageId            -> SitePageDto         [settings]
 *   PATCH  /api/servers/:id/site/pages/:pageId UpdateSitePageInput -> SitePageDto [settings]
 *   DELETE /api/servers/:id/site/pages/:pageId            -> { ok }              [settings]
 *   POST   /api/servers/:id/site/pages/reorder ReorderSitePagesInput -> SitePagesResponse [settings]
 *   POST   /api/servers/:id/site/preview SitePreviewInput -> SitePreviewResponse [settings]
 *   GET    /api/servers/:id/site/files                    -> SiteFilesResponse   [settings]
 *   POST   /api/servers/:id/site/files/upload (multipart field `files`) -> SiteUploadResponse [settings]
 *   DELETE /api/servers/:id/site/files/:fileId            -> { ok }              [settings]
 *   POST   /api/servers/:id/site/domains AddSiteDomainInput -> CustomDomainDto   [settings]
 *   POST   /api/servers/:id/site/domains/:host/verify     -> CustomDomainDto     [settings]
 *   DELETE /api/servers/:id/site/domains/:host            -> { ok }              [settings]
 *   POST   /api/admin/servers/:serverId/site/takedown SiteTakedownInput -> SiteDto (operator)
 *   DELETE /api/admin/servers/:serverId/site/takedown     -> SiteDto             (operator)
 *
 * A server without a site answers 409 `site_missing` on every route that
 * needs one; `GET .../site` answers `{ site: null }`.
 */

/** Catalog id of the add-on (fixed: billing meters will filter on it). */
export const WEBSITE_ADDON_ID = "website";

/**
 * Fields of this contract that carry a secret and are returned only once.
 * The site add-on has none: the domain verification value is published in
 * DNS by the customer and is not a secret.
 */
export const SECRET_FIELDS: readonly string[] = [];

export const SITE_TITLE_MAX_CHARS = 60;
export const SITE_TAGLINE_MAX_CHARS = 160;
export const SITE_PAGE_TITLE_MAX_CHARS = 80;
export const SITE_PAGE_SLUG_MAX_CHARS = 48;
/**
 * Hard cap of one page's Markdown, in characters. A technical limit of the
 * contract (request size, render time), not a plan limit.
 */
export const SITE_PAGE_BODY_MAX_CHARS = 100_000;
export const SITE_FILE_NAME_MAX_CHARS = 120;
/** Slug of the page shown at `/`. Every site has one and it cannot be deleted. */
export const SITE_HOME_SLUG = "index";
/** Accent colour of a new site. */
export const SITE_DEFAULT_ACCENT = "#4f46e5";
/** Path prefix of uploaded files on the public site (`/files/<name>`). */
export const SITE_FILES_PATH = "/files";

// ---------------------------------------------------------------------------
// Address
// ---------------------------------------------------------------------------

/**
 * Label of a site address `<label>.<SITES_DNS_ZONE>`: the same syntax and
 * reserved names as game server subdomains.
 */
export const SiteLabelSchema = SubdomainSchema;

/** `<label>.<zone>`, or null when the platform has no sites zone. */
export function siteHostname(
	label: string,
	zone: string | null | undefined
): string | null {
	return zone ? `${label}.${zone}` : null;
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

const PAGE_SLUG = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const DOUBLE_HYPHEN = /--/;

/**
 * Slugs a page cannot use: paths the public site serves itself. Paths with
 * a dot or an underscore (`robots.txt`, `sitemap.xml`, `_alchemy`) can
 * never be slugs, so they are not listed.
 */
export const RESERVED_PAGE_SLUGS = ["files", "internal"] as const;

export function isValidPageSlug(slug: string): boolean {
	return (
		slug.length >= 1 &&
		slug.length <= SITE_PAGE_SLUG_MAX_CHARS &&
		PAGE_SLUG.test(slug) &&
		!DOUBLE_HYPHEN.test(slug) &&
		!(RESERVED_PAGE_SLUGS as readonly string[]).includes(slug)
	);
}

export const SitePageSlugSchema = z
	.string()
	.trim()
	.toLowerCase()
	.refine(isValidPageSlug, {
		message: `Use 1-${SITE_PAGE_SLUG_MAX_CHARS} lowercase letters, digits or single hyphens`,
	});

const NON_SLUG_RUN = /[^a-z0-9]+/g;
const EDGE_HYPHENS = /^-+|-+$/g;

/** A slug made from a page title ("Server Rules" gives `server-rules`); null when nothing usable is left. */
export function slugFromTitle(title: string): string | null {
	const slug = title
		.toLowerCase()
		.normalize("NFKD")
		.replace(NON_SLUG_RUN, "-")
		.replace(EDGE_HYPHENS, "")
		.slice(0, SITE_PAGE_SLUG_MAX_CHARS)
		.replace(EDGE_HYPHENS, "");
	return isValidPageSlug(slug) ? slug : null;
}

/** Public path of a page (`/` for the home page). */
export function sitePagePath(slug: string): string {
	return slug === SITE_HOME_SLUG ? "/" : `/${slug}`;
}

const TAB = 9;
const LINE_FEED = 10;
const CARRIAGE_RETURN = 13;
const FIRST_PRINTABLE = 32;
const DELETE = 127;

/**
 * Whether text holds a control character. With `multiline`, tabs and line
 * breaks are fine (page Markdown); without it they count too (titles).
 */
export function hasControlCharacters(
	value: string,
	multiline = false
): boolean {
	for (let index = 0; index < value.length; index += 1) {
		const code = value.charCodeAt(index);
		const lineControl =
			code === TAB || code === LINE_FEED || code === CARRIAGE_RETURN;
		if (
			code === DELETE ||
			(code < FIRST_PRINTABLE && !(multiline && lineControl))
		) {
			return true;
		}
	}
	return false;
}

const PageTitleSchema = z
	.string()
	.trim()
	.min(1)
	.max(SITE_PAGE_TITLE_MAX_CHARS)
	.refine((value) => !hasControlCharacters(value), {
		message: "Remove control characters",
	});

/** Markdown source of a page. Tabs and line breaks are kept, other control characters are refused. */
export const SitePageBodySchema = z
	.string()
	.max(SITE_PAGE_BODY_MAX_CHARS)
	.refine((value) => !hasControlCharacters(value, true), {
		message: "Remove control characters",
	});

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

/**
 * The fixed set of blocks a page can use. A block is written on its own
 * lines: `:::callout warning`, the text, then `:::`. Blocks without text
 * (`server-status`, `how-to-join`, `files`, `ban-list`) are one line,
 * `:::server-status`. Any other name is shown as plain text.
 */
export const SITE_BLOCKS = [
	"callout",
	"steps",
	"server-status",
	"how-to-join",
	"files",
	"ban-list",
] as const;
export type SiteBlockName = (typeof SITE_BLOCKS)[number];

/** Blocks that wrap Markdown text and end with a `:::` line. */
export const SITE_CONTAINER_BLOCKS: readonly SiteBlockName[] = [
	"callout",
	"steps",
];

export const SITE_CALLOUT_KINDS = ["info", "warning", "success"] as const;
export type SiteCalloutKind = (typeof SITE_CALLOUT_KINDS)[number];

export function isSiteBlockName(name: string): name is SiteBlockName {
	return (SITE_BLOCKS as readonly string[]).includes(name);
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

/**
 * File types the public site sends inline, by extension. Everything else
 * (SVG, HTML, scripts, archives, maps) is sent as a download.
 */
export const SITE_INLINE_IMAGE_TYPES: Readonly<Record<string, string>> = {
	avif: "image/avif",
	gif: "image/gif",
	jpeg: "image/jpeg",
	jpg: "image/jpeg",
	png: "image/png",
	webp: "image/webp",
};

/** Content type of every file that is not an inline image. */
export const SITE_DOWNLOAD_CONTENT_TYPE = "application/octet-stream";

const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const DOT_RUN = /\.{2,}/;
const DOT_RUNS = /\.{2,}/g;
const UNSAFE_NAME_RUN = /[^A-Za-z0-9._-]+/g;
const LEADING_NAME_JUNK = /^[._-]+/;
const TRAILING_NAME_JUNK = /[._-]+$/;
const PATH_SEPARATORS = /[\\/]/;

/** Whether `name` is a stored site file name: one path segment of safe characters. */
export function isValidSiteFileName(name: string): boolean {
	return (
		name.length >= 1 &&
		name.length <= SITE_FILE_NAME_MAX_CHARS &&
		FILE_NAME.test(name) &&
		!DOT_RUN.test(name) &&
		!name.endsWith(".")
	);
}

export const SiteFileNameSchema = z.string().refine(isValidSiteFileName, {
	message: "Use letters, digits, dots, hyphens and underscores",
});

/**
 * The stored name for an uploaded file: the last path segment of what the
 * browser sent, with every character outside letters, digits, dot, hyphen
 * and underscore replaced by a hyphen. Null when nothing usable is left.
 */
export function safeSiteFileName(raw: string): string | null {
	const last = raw.split(PATH_SEPARATORS).pop() ?? "";
	const cleaned = last
		.normalize("NFKD")
		.replace(UNSAFE_NAME_RUN, "-")
		.replace(DOT_RUNS, ".")
		.replace(LEADING_NAME_JUNK, "")
		.slice(0, SITE_FILE_NAME_MAX_CHARS)
		.replace(TRAILING_NAME_JUNK, "");
	return isValidSiteFileName(cleaned) ? cleaned : null;
}

export const SiteFileKindSchema = z.enum(["image", "download"]);
export type SiteFileKind = z.infer<typeof SiteFileKindSchema>;

/** Lowercase extension of a file name, without the dot ("" when it has none). */
export function siteFileExtension(name: string): string {
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/**
 * How the public site sends a file. Decided from the stored name alone,
 * never from a type the uploader claimed and never by looking at the bytes.
 */
export function siteFileDelivery(name: string): {
	contentType: string;
	inline: boolean;
	kind: SiteFileKind;
} {
	const type = SITE_INLINE_IMAGE_TYPES[siteFileExtension(name)];
	return type
		? { contentType: type, inline: true, kind: "image" }
		: {
				contentType: SITE_DOWNLOAD_CONTENT_TYPE,
				inline: false,
				kind: "download",
			};
}

/** Public path of a file (`/files/<name>`). */
export function siteFilePath(name: string): string {
	return `${SITE_FILES_PATH}/${encodeURIComponent(name)}`;
}

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

const ACCENT = /^#[0-9a-f]{6}$/;

/** Accent colour of the theme: `#rrggbb`, lowercase. */
export const SiteAccentSchema = z
	.string()
	.trim()
	.toLowerCase()
	.regex(ACCENT, "Use a colour like #4f46e5");

const SiteTitleSchema = z
	.string()
	.trim()
	.min(1)
	.max(SITE_TITLE_MAX_CHARS)
	.refine((value) => !hasControlCharacters(value), {
		message: "Remove control characters",
	});

const SiteTaglineSchema = z
	.string()
	.trim()
	.max(SITE_TAGLINE_MAX_CHARS)
	.refine((value) => !hasControlCharacters(value), {
		message: "Remove control characters",
	});

export const SiteTakedownDtoSchema = z.object({
	at: z.string(),
	reason: z.string().nullable(),
});

/** Caps of a site (placeholders until the owner decides; see the price file). */
export const SiteLimitsDtoSchema = z.object({
	maxCustomDomains: z.number().int().min(0),
	maxFileBytes: z.number().int().min(0),
	maxFiles: z.number().int().min(0),
	maxPages: z.number().int().min(0),
	maxTotalBytes: z.number().int().min(0),
});
export type SiteLimitsDto = z.infer<typeof SiteLimitsDtoSchema>;

export const SiteUsageDtoSchema = z.object({
	files: z.number().int().min(0),
	pages: z.number().int().min(0),
	totalBytes: z.number().int().min(0),
});
export type SiteUsageDto = z.infer<typeof SiteUsageDtoSchema>;

export const SiteDtoSchema = z.object({
	accent: z.string(),
	createdAt: z.string(),
	/** Custom domains of the site (records to create, status). */
	domains: z.array(CustomDomainDtoSchema),
	/** `<label>.<SITES_DNS_ZONE>`; null when the platform has no sites zone. */
	hostname: z.string().nullable(),
	label: z.string(),
	/** False: the owner switched the site off; visitors get "not found". */
	published: z.boolean(),
	tagline: z.string(),
	/** Set while an operator has taken the site offline. */
	takedown: SiteTakedownDtoSchema.nullable(),
	title: z.string(),
	updatedAt: z.string(),
	/** Address visitors open: the first verified custom domain, else the platform address. */
	url: z.string().nullable(),
});
export type SiteDto = z.infer<typeof SiteDtoSchema>;

/** Why a server cannot have a site right now (null: it can). */
export const SiteUnavailableReasonSchema = z.enum([
	/** The platform has no sites zone (`SITES_DNS_ZONE`). */
	"not_configured",
	/** The server is not on a paid plan. */
	"plan_required",
	/** The server is not paid for, suspended or being deleted. */
	"server_inactive",
]);
export type SiteUnavailableReason = z.infer<typeof SiteUnavailableReasonSchema>;

/** `GET /api/servers/:id/site`. */
export const SiteResponseSchema = z.object({
	limits: SiteLimitsDtoSchema,
	site: SiteDtoSchema.nullable(),
	unavailable: SiteUnavailableReasonSchema.nullable(),
	usage: SiteUsageDtoSchema,
	/** The platform's sites zone, to show `<label>.<zone>` while typing; null when off. */
	zone: z.string().nullable(),
});
export type SiteResponse = z.infer<typeof SiteResponseSchema>;

export const SitePageSummaryDtoSchema = z.object({
	id: z.string(),
	/** Shown in the site's navigation. */
	inNav: z.boolean(),
	order: z.number().int(),
	/** Public path (`/` for the home page). */
	path: z.string(),
	slug: z.string(),
	title: z.string(),
	updatedAt: z.string(),
});
export type SitePageSummaryDto = z.infer<typeof SitePageSummaryDtoSchema>;

export const SitePageDtoSchema = SitePageSummaryDtoSchema.extend({
	/** Markdown source. */
	body: z.string(),
});
export type SitePageDto = z.infer<typeof SitePageDtoSchema>;

export const SitePagesResponseSchema = z.object({
	pages: z.array(SitePageSummaryDtoSchema),
});
export type SitePagesResponse = z.infer<typeof SitePagesResponseSchema>;

export const SiteFileDtoSchema = z.object({
	createdAt: z.string(),
	id: z.string(),
	kind: SiteFileKindSchema,
	name: z.string(),
	/** Public path, also what a page writes in `![alt](...)` or a link. */
	path: z.string(),
	sizeBytes: z.number().int().min(0),
});
export type SiteFileDto = z.infer<typeof SiteFileDtoSchema>;

export const SiteFilesResponseSchema = z.object({
	files: z.array(SiteFileDtoSchema),
	usage: SiteUsageDtoSchema,
});
export type SiteFilesResponse = z.infer<typeof SiteFilesResponseSchema>;

export const SiteUploadResponseSchema = z.object({
	files: z.array(SiteFileDtoSchema),
	usage: SiteUsageDtoSchema,
});
export type SiteUploadResponse = z.infer<typeof SiteUploadResponseSchema>;

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

/** How the add-on is paid: with the server's plan, or from the credit wallet. */
export const SitePaymentMethodSchema = z.enum(["plan", "credits"]);
export type SitePaymentMethod = z.infer<typeof SitePaymentMethodSchema>;

export const CreateSiteInputSchema = z.object({
	label: SiteLabelSchema,
	/** Default: with the plan. */
	payWith: SitePaymentMethodSchema.optional(),
	title: SiteTitleSchema,
});
export type CreateSiteInput = z.input<typeof CreateSiteInputSchema>;

export const UpdateSiteInputSchema = z
	.object({
		accent: SiteAccentSchema,
		label: SiteLabelSchema,
		published: z.boolean(),
		tagline: SiteTaglineSchema,
		title: SiteTitleSchema,
	})
	.partial();
export type UpdateSiteInput = z.input<typeof UpdateSiteInputSchema>;

export const CreateSitePageInputSchema = z.object({
	body: SitePageBodySchema.default(""),
	inNav: z.boolean().default(true),
	/** Default: made from the title. */
	slug: SitePageSlugSchema.optional(),
	title: PageTitleSchema,
});
export type CreateSitePageInput = z.input<typeof CreateSitePageInputSchema>;

export const UpdateSitePageInputSchema = z
	.object({
		body: SitePageBodySchema,
		inNav: z.boolean(),
		slug: SitePageSlugSchema,
		title: PageTitleSchema,
	})
	.partial();
export type UpdateSitePageInput = z.input<typeof UpdateSitePageInputSchema>;

/** Every page id of the site, in the new order. */
export const ReorderSitePagesInputSchema = z.object({
	pageIds: z.array(z.string().min(1).max(64)).min(1).max(500),
});
export type ReorderSitePagesInput = z.input<typeof ReorderSitePagesInputSchema>;

export const SitePreviewInputSchema = z.object({
	body: SitePageBodySchema,
	title: PageTitleSchema.optional(),
});
export type SitePreviewInput = z.input<typeof SitePreviewInputSchema>;

/**
 * A whole HTML document made by the public site's own renderer. Show it
 * only inside an `iframe` with an empty `sandbox` attribute, never as part
 * of the panel page.
 */
export const SitePreviewResponseSchema = z.object({ html: z.string() });
export type SitePreviewResponse = z.infer<typeof SitePreviewResponseSchema>;

export const AddSiteDomainInputSchema = z.object({
	host: CustomDomainHostSchema,
});
export type AddSiteDomainInput = z.input<typeof AddSiteDomainInputSchema>;

export const SiteTakedownInputSchema = z.object({
	reason: z.string().trim().max(500).optional(),
});
export type SiteTakedownInput = z.input<typeof SiteTakedownInputSchema>;
