/**
 * Request ids and error ids: how a problem a person reports is found again
 * in the logs. Shared by the API, the web app and the game server agent.
 *
 * - Every API request has a request id: the `x-request-id` the caller sent
 *   (when it is well formed) or a fresh one. It is returned in the response
 *   and sits on every log line of the request, and on the agent's lines for
 *   the calls that request made.
 * - What a person sees and pastes is the error id: the first
 *   {@link ERROR_ID_LENGTH} characters of the request id (or, for an error
 *   that never reached the API, a random id of the same length).
 */

/** Header carrying the request id, in both directions. */
export const REQUEST_ID_HEADER = "x-request-id";

/** Characters of a request id a person sees. */
export const ERROR_ID_LENGTH = 8;

const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$/;
const HEX_RADIX = 16;

/** Whether `value` may be kept as a request id (bounded, no spaces or control characters). */
export function isValidRequestId(value: unknown): value is string {
	return typeof value === "string" && REQUEST_ID_PATTERN.test(value);
}

/** A new request id (a UUID). */
export function newRequestId(): string {
	return crypto.randomUUID();
}

/** The caller's request id when well formed, else a new one. */
export function resolveRequestId(incoming: string | null | undefined): string {
	return isValidRequestId(incoming) ? incoming : newRequestId();
}

/** The short id a person sees for a request id. */
export function shortErrorId(requestId: string): string {
	return requestId.slice(0, ERROR_ID_LENGTH).toLowerCase();
}

/** A new random error id (for an error that has no request id). */
export function newErrorId(): string {
	// Two hex digits per byte, no modulo: every digit is equally likely.
	const bytes = crypto.getRandomValues(
		new Uint8Array(Math.ceil(ERROR_ID_LENGTH / 2))
	);
	let id = "";
	for (const byte of bytes) {
		id += byte.toString(HEX_RADIX).padStart(2, "0");
	}
	return id.slice(0, ERROR_ID_LENGTH);
}

export interface ErrorReportInput {
	/** The short error id shown to the person. */
	errorId: string;
	/** The page address, without the query string. */
	page?: string | null;
	/** The full request id, when the error came from an API call. */
	requestId?: string | null;
	/** When it happened. */
	time?: Date;
	/** The app build (commit) the page runs. */
	version: string;
}

/** Shown when a build has no id (dev). */
export const UNKNOWN_VERSION = "dev";

/** The version text shown next to an error id. */
export function versionLabel(build: string | null | undefined): string {
	return build && build.length > 0 ? build : UNKNOWN_VERSION;
}

/**
 * The text the Copy button puts on the clipboard: short lines a person can
 * paste into a report. No account details, only ids, build, page and time.
 */
export function formatErrorReport(input: ErrorReportInput): string {
	const lines = [
		`Error id: ${input.errorId}`,
		...(input.requestId && input.requestId !== input.errorId
			? [`Request id: ${input.requestId}`]
			: []),
		`Version: ${versionLabel(input.version)}`,
		...(input.page ? [`Page: ${input.page}`] : []),
		`Time: ${(input.time ?? new Date()).toISOString()}`,
	];
	return lines.join("\n");
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g;
const SECRET_PAIR =
	/\b(password|passwd|pwd|token|secret|api[_-]?key|authorization|cookie)(["']?\s*[:=]\s*["']?)[^\s"'&,;}]+/gi;
const KEY_LIKE = /\b(?:alch|sk|pk|ghp|gho|xox[a-z])_[A-Za-z0-9_-]{12,}/g;

/**
 * Removes what must never reach a log from text a client sent (messages and
 * stacks): email addresses, bearer and basic credentials, JWTs, API key
 * shapes and `password=`, `token=` style pairs.
 */
export function scrubSecrets(text: string): string {
	return text
		.replace(BEARER, "$1 [redacted]")
		.replace(JWT, "[redacted]")
		.replace(KEY_LIKE, "[redacted]")
		.replace(SECRET_PAIR, "$1$2[redacted]")
		.replace(EMAIL, "[email]");
}

const QUERY_OR_HASH = /[?#]/;

/** `url` without query string or hash (both can carry tokens); text that is not a URL is cut at `?` / `#`. */
export function stripUrlQuery(url: string): string {
	const cut = url.search(QUERY_OR_HASH);
	return cut === -1 ? url : url.slice(0, cut);
}

/**
 * Paths whose next segment is a live secret: the web invite page and the
 * password reset page (its token is normally in the query, which is cut
 * anyway), and their API routes.
 */
const SECRET_PATH =
	/^((?:[a-z][a-z0-9+.-]*:\/\/[^/]+)?\/(?:invite|reset-password|api\/invites|api\/auth\/reset-password))\/[^/]+/i;

/**
 * A page address that is safe to show, copy or log: no query or hash, and
 * the token in an invite or password reset path replaced
 * (`/invite/<token>` → `/invite/[redacted]`). Works on full URLs and paths.
 */
export function pageWithoutSecrets(url: string): string {
	return stripUrlQuery(url).replace(SECRET_PATH, "$1/[redacted]");
}
