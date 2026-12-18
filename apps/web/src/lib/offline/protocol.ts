/**
 * The paths and the message the offline worker (public/sw.js) shares with
 * the site. sw.js is plain JavaScript served as is, so it repeats these
 * values; sw.test.ts fails when the two drift apart.
 */

/** The worker's script, registered with scope "/". */
export const SW_PATH = "/sw.js";

/** The offline page (app/offline/route.ts), cached when the worker installs. */
export const OFFLINE_PATH = "/offline";

/** The site's sans font, as the worker stores it for the offline page. */
export const OFFLINE_FONT_PATH = "/offline/geist.woff2";

/** Asks the worker to refresh its copy of the offline page and font. */
export const REFRESH_MESSAGE = "alchemy-offline:refresh";

export interface RefreshMessage {
	/** The site's build id: a new one refetches the offline page. */
	build: string;
	/** The site's sans font file (next/font), when it could be found. */
	font: string | null;
	type: typeof REFRESH_MESSAGE;
}
