/**
 * A URL path with a malformed percent escape (`/invite/%E0`, `/%`, `/a/%zz`)
 * cannot be decoded. Next 16 throws a DecodeError for it while rendering an
 * App Router route, before route code runs, and with no pages-router error
 * page to show it ends as a bare "Internal Server Error" text response. The
 * proxy (src/proxy.ts) catches these paths first and rewrites them to a path
 * no page matches, so the normal not-found screen renders with a 404.
 */

/** Where a malformed path is rewritten: no route matches it, so Next serves app/not-found.tsx. */
export const BAD_ESCAPE_REWRITE_PATH = "/not-found-malformed-url";

/** True when `pathname` (as sent, still percent-encoded) has a malformed escape. */
export function hasMalformedEscape(pathname: string): boolean {
	if (!pathname.includes("%")) {
		return false;
	}
	try {
		decodeURIComponent(pathname);
		return false;
	} catch {
		return true;
	}
}
