import { z } from "zod";

/** Community websites: names, kinds and paths of the files a site stores. */

export const SITE_FILE_NAME_MAX_CHARS = 120;
/** Path prefix of uploaded files on the public site (`/files/<name>`). */
export const SITE_FILES_PATH = "/files";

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
