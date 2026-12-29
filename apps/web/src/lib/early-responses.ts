/**
 * Answers the page asked for before its scripts had loaded (#56). The inline
 * script of `lib/early-requests.ts` puts them on `window`; the first read of
 * the same address takes the answer instead of asking again.
 */

/** Where the inline script leaves them: by address, with the time it asked. */
export const EARLY_RESPONSES_KEY = "__alchemyEarly";

/** Older than this and the read asks the API itself. */
export const EARLY_RESPONSE_MS = 20_000;

export interface EarlyResponse {
	/** `Date.now()` of the request. */
	at: number;
	/** Null when it failed: the read then asks again and reports the error. */
	response: Promise<Response | null>;
}

interface EarlyWindow {
	[EARLY_RESPONSES_KEY]?: Record<string, EarlyResponse | undefined>;
}

/** The early answer for `url`, once; null when there is none to use. */
export async function takeEarlyResponse(url: string): Promise<Response | null> {
	const early = (globalThis as unknown as EarlyWindow)[EARLY_RESPONSES_KEY];
	const entry = early?.[url];
	if (!(early && entry)) {
		return null;
	}
	early[url] = undefined;
	if (Date.now() - entry.at > EARLY_RESPONSE_MS) {
		return null;
	}
	return await entry.response;
}

/** Forgets them all: something changed, or the user signed out. */
export function dropEarlyResponses(): void {
	(globalThis as unknown as EarlyWindow)[EARLY_RESPONSES_KEY] = undefined;
}
