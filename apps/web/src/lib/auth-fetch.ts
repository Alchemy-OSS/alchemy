import {
	NETWORK_ERROR_CODE,
	NETWORK_ERROR_TEXT,
} from "@alchemy/shared/client-errors";

/** A status the auth pages treat as "try again", never as a refusal. */
const NO_ANSWER_STATUS = 503;

/**
 * `fetch` for Better Auth's client. Without an answer (offline, DNS, or an
 * edge page without CORS headers) `fetch` throws, and so would every
 * `authClient` call: its form then stays silent or busy (#299). Here that
 * becomes an error answer, so callers get `{ error }` with the sentence the
 * rest of the panel shows. A canceled request stays a cancel.
 */
export async function authFetch(
	input: string | URL | Request,
	init?: RequestInit
): Promise<Response> {
	try {
		return await fetch(input, init);
	} catch (error) {
		if (error instanceof Error && error.name === "AbortError") {
			throw error;
		}
		return Response.json(
			{ code: NETWORK_ERROR_CODE, message: NETWORK_ERROR_TEXT },
			{ status: NO_ANSWER_STATUS }
		);
	}
}

/**
 * A password sign-in names the page it is for, so that the link mailed to an
 * unverified address leads there (#300). Better Auth's client would also
 * load that page anew after a sign-in that worked; the form opens it itself.
 */
export function keepPageOnSignIn(context: {
	data?: unknown;
	request: { url: string | URL };
}): void {
	const { data } = context;
	if (
		String(context.request.url).includes("/sign-in/email") &&
		typeof data === "object" &&
		data !== null &&
		"redirect" in data
	) {
		data.redirect = false;
	}
}
