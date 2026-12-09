import { STARTS_PAUSED_CODE } from "./starts-paused";

/**
 * How every client (web, extension, phone app) turns a failed API call into
 * the one sentence it shows. The code is read from the `ApiError` body,
 * never from English text, and a body that is not an `ApiError` (an HTML
 * page from Cloudflare or a proxy, an empty body) never reaches the screen:
 * the person sees a plain sentence instead.
 */

/** What a client shows when a start is refused with `starts_paused`. */
export const STARTS_PAUSED_TEXT =
	"Starts are paused for maintenance. Your server and files are safe, and you can start it again once maintenance ends.";

/** What a client shows for an error response that is not an `ApiError`. */
export const UNREADABLE_ERROR_TEXT =
	"Alchemy could not finish that request. Try again in a moment.";

/** What a client shows when the request never got an answer. */
export const NETWORK_ERROR_TEXT =
	"Alchemy could not be reached. Check your connection and try again.";

/** `code` of an error response that is not an `ApiError`. */
export const HTTP_ERROR_CODE = "http_error";

/** `code` of a request that never got an answer. */
export const NETWORK_ERROR_CODE = "network_error";

/** A failed API call as a client shows it. */
export interface ClientApiError {
	code: string;
	details?: unknown;
	message: string;
}

/** The `error` of an `ApiError` body, or null when `body` is not one. */
function apiErrorOf(
	body: unknown
): { code: string; details?: unknown; message: string } | null {
	if (typeof body !== "object" || body === null || !("error" in body)) {
		return null;
	}
	const { error } = body as { error?: unknown };
	if (typeof error !== "object" || error === null) {
		return null;
	}
	const { code, details, message } = error as Record<string, unknown>;
	if (typeof code !== "string" || typeof message !== "string") {
		return null;
	}
	return { code, details, message };
}

/**
 * The error a client shows for a non-2xx response whose body is `text`.
 * An `ApiError` keeps its code, message and details, except `starts_paused`,
 * which shows {@link STARTS_PAUSED_TEXT}. Anything else is
 * {@link HTTP_ERROR_CODE} with {@link UNREADABLE_ERROR_TEXT}.
 */
export function clientApiError(text: string): ClientApiError {
	let body: unknown = null;
	try {
		body = text ? JSON.parse(text) : null;
	} catch {
		body = null;
	}
	const error = apiErrorOf(body);
	if (error === null) {
		return { code: HTTP_ERROR_CODE, message: UNREADABLE_ERROR_TEXT };
	}
	if (error.code === STARTS_PAUSED_CODE) {
		return {
			code: STARTS_PAUSED_CODE,
			details: error.details,
			message: STARTS_PAUSED_TEXT,
		};
	}
	return error;
}

/** Whether `error` (anything with a `code`) is a refused start. */
export function isStartsPaused(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		(error as { code?: unknown }).code === STARTS_PAUSED_CODE
	);
}
