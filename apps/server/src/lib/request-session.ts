import type { AppDeps } from "../types";

/** The part of Better Auth's `getSession` answer the API reads (null: signed out). */
export interface RequestSession {
	session?: { id?: string } | null;
	user?: unknown;
}

interface Lookup {
	fresh: boolean;
	result: Promise<RequestSession | null>;
}

/**
 * Lookups by the request's own `Headers` object: the entry lives exactly as
 * long as the request, and another request (another user) never sees it.
 */
const lookups = new WeakMap<Headers, Lookup>();

/**
 * Better Auth's session lookup, once per request: the logging middleware,
 * `requireUser` and the routes share one answer instead of asking again
 * (each ask reads the session and the user from MongoDB when the cookie
 * cache does not apply, e.g. bearer clients and fresh routes).
 *
 * `fresh` skips the 5-minute cookie cache. A fresh answer serves later
 * plain asks of the same request; a plain answer is never reused where a
 * fresh one is asked for (a new lookup runs and replaces it).
 */
export function lookupSession(
	auth: AppDeps["auth"],
	headers: Headers,
	options: { fresh?: boolean } = {}
): Promise<RequestSession | null> {
	const fresh = options.fresh === true;
	const known = lookups.get(headers);
	if (known && (known.fresh || !fresh)) {
		return known.result;
	}
	const result: Promise<RequestSession | null> = auth.api.getSession({
		headers,
		...(fresh ? { query: { disableCookieCache: true } } : {}),
	});
	lookups.set(headers, { fresh, result });
	// A failure is not kept: a later ask of the request tries again.
	result.catch(() => {
		if (lookups.get(headers)?.result === result) {
			lookups.delete(headers);
		}
	});
	return result;
}
