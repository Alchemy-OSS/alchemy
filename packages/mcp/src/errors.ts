import { STARTS_PAUSED_CODE, userLinkOf } from "@amajorai/alchemy-sdk";

import { RefusedError } from "./refusal";
import { cleanLine, LIMITS, redact, UNTRUSTED_WARNING } from "./safety";
import { ADDRESS_CHARS, ENUM_CHARS, num } from "./tool-kit";

/**
 * How a failed call reads for the assistant: a stable `code`, a plain
 * `message` and, where it fits, `next` (what to do or call instead) and a
 * payment or approval `link` for the user.
 */

/** One failure as the assistant reads it (see above). */
export interface ErrorText {
	code: string;
	/** The API's own words, cleaned. Untrusted. */
	detail?: string;
	/** A payment or approval link from the API, for the user to open. */
	link?: string;
	message: string;
	next?: string;
}

function errorFields(error: unknown) {
	const fields = (
		typeof error === "object" && error !== null ? error : {}
	) as Record<string, unknown>;
	const details = (
		typeof fields.details === "object" && fields.details !== null
			? fields.details
			: {}
	) as Record<string, unknown>;
	const link = userLinkOf(details);
	return {
		code: cleanLine(fields.code, ENUM_CHARS),
		link: link === undefined ? "" : cleanLine(link, ADDRESS_CHARS * 4),
		message: cleanLine(fields.message, LIMITS.errorChars),
		name: cleanLine(fields.name, ENUM_CHARS),
		next: cleanLine(details.next, LIMITS.errorChars),
		status: num(fields.status),
	};
}

/**
 * What to do next after an API error code, when the API does not say. A
 * tool named here must exist (a test checks every snake_case name).
 */
export const NEXT_BY_CODE: Record<string, string> = {
	agent_offline:
		"Call wake_server, wait until get_server shows the status active, then try again.",
	approval_required:
		"Give the user the link in this answer to approve, then try the same call again once they have.",
	checkout_required:
		"Give the user the checkout link in this answer; the server is set up once it is paid.",
	not_found: "Check the id with list_servers.",
	over_key_limit:
		"Give the user the link in this answer: they approve this purchase or raise the API key's limit.",
	quote_expired:
		"The price quote ran out: ask for the price again, then try again.",
	rate_limited: "Wait a moment, then try again.",
	session_required:
		"Only a person signed in to the Alchemy panel can do this. Send the user there.",
	[STARTS_PAUSED_CODE]:
		"Do not try again now: tell the user that starting servers is paused. Stopping, hibernating, files and backups still work.",
	unavailable: "Wait a moment, then try again.",
	wallet_insufficient:
		"Give the user the link in this answer to add credit or approve the payment.",
};

/**
 * What the assistant reads for a refused start. The same sentence as the
 * API's (`STARTS_PAUSED_MESSAGE` in `@alchemy/shared/starts-paused`; a test
 * keeps the two equal), fixed here so it is not passed on as untrusted text.
 */
export const STARTS_PAUSED_TEXT =
	"Starting new servers is paused for maintenance";

const NEXT_BY_STATUS: Record<number, string> = {
	404: "Check the id with list_servers.",
	429: "Wait a moment, then try again.",
};

const CODE_BY_NAME: Record<string, string> = {
	ConnectionError: "connection_error",
	TimeoutError: "timeout",
};

const STATUS_MESSAGES: Record<number, string> = {
	401: "Alchemy did not accept the API key. The user should check ALCHEMY_API_KEY in this MCP server's settings.",
	403: "The API key is not allowed to do this. Its servers and permissions are set in the Alchemy panel under Account, API keys.",
	404: "Not found. Check the server id with list_servers; the API key may not cover this server.",
	429: "Too many requests. Wait a moment and try again.",
};

const NAME_MESSAGES: Record<string, string> = {
	ConnectionError:
		"Could not reach Alchemy. Check the internet connection and try again.",
	TimeoutError: "Alchemy did not answer in time. Try again in a moment.",
};

/** Answers of a proxy that stopped waiting while the API works on. */
const GAVE_UP_STATUSES = new Set([502, 504, 524]);
const UNSURE_MESSAGE =
	"No answer from Alchemy, so this change may be done or still running.";
const UNSURE_NEXT =
	"Do not repeat it yet: look at get_activity and at the server to see whether the change was made.";

/** True when Alchemy never said whether the change was made. */
function gaveNoAnswer(
	fields: { name: string; status: number | null },
	code: string
): boolean {
	return (
		Object.hasOwn(CODE_BY_NAME, fields.name) ||
		(code === "http_error" && GAVE_UP_STATUSES.has(fields.status ?? 0))
	);
}

/**
 * A failure in words for the assistant. Never holds a stack or a header.
 * `change` is true for a tool that changes something: without an answer
 * nobody knows whether it did.
 */
export function describeError(error: unknown, change = false): ErrorText {
	if (error instanceof RefusedError) {
		return {
			code: error.code,
			message: error.message,
			...(error.next ? { next: error.next } : {}),
		};
	}
	const fields = errorFields(error);
	const code =
		fields.code ||
		CODE_BY_NAME[fields.name] ||
		(fields.status === null ? "error" : `http_${fields.status}`);
	const next =
		fields.next ||
		NEXT_BY_CODE[code] ||
		(fields.status === null ? undefined : NEXT_BY_STATUS[fields.status]);
	const extra = {
		...(fields.link ? { link: fields.link } : {}),
		...(next ? { next } : {}),
	};
	if (code === "agent_offline") {
		return {
			code,
			message:
				"The server is asleep or cannot be reached right now. Wake it first, or try again in a moment.",
			...extra,
		};
	}
	if (code === STARTS_PAUSED_CODE) {
		return { code, message: STARTS_PAUSED_TEXT, ...extra };
	}
	if (change && gaveNoAnswer(fields, code)) {
		return {
			code,
			detail: fields.message === "" ? undefined : fields.message,
			message: UNSURE_MESSAGE,
			next: UNSURE_NEXT,
		};
	}
	const known =
		(fields.status === null ? undefined : STATUS_MESSAGES[fields.status]) ??
		NAME_MESSAGES[fields.name];
	return {
		code,
		detail: fields.message === "" ? undefined : fields.message,
		message: known ?? "Alchemy answered with an error.",
		...extra,
	};
}

export function renderError(
	error: ErrorText,
	secrets: readonly string[]
): string {
	const { detail, ...summary } = error;
	const body =
		detail === undefined
			? { error: summary }
			: {
					caution: UNTRUSTED_WARNING,
					cautionFields: ["detail"],
					detail,
					error: summary,
				};
	return redact(JSON.stringify(body), secrets);
}
