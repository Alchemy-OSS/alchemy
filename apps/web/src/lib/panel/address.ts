import { ADDRESS_EVENT } from "@/lib/url-param";

/**
 * Change the address bar when only the search params differ (the folder in
 * Files, the open file, the chart range). The page is already in the browser,
 * so nothing is asked of the web server: `useSearchParams` follows the
 * browser's own history calls, and Back and Forward work as usual. Views that
 * read the address directly (lib/use-url-param.ts) hear of it through
 * {@link ADDRESS_EVENT}.
 */
export function pushAddress(href: string): void {
	window.history.pushState(null, "", href);
	window.dispatchEvent(new Event(ADDRESS_EVENT));
}

/** Like {@link pushAddress}, without adding a step to the history. */
export function replaceAddress(href: string): void {
	window.history.replaceState(null, "", href);
	window.dispatchEvent(new Event(ADDRESS_EVENT));
}
