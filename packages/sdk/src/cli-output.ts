import {
	AlchemyError,
	ApiError,
	ConnectionError,
	TimeoutError,
} from "./errors";

/**
 * How the CLI talks to scripts and AI agents: one JSON document on stdout
 * when asked for (`--json`) or when stdout is not a terminal, and exit
 * codes that never change meaning.
 */

export const EXIT_CODES = {
	/** 1: the API refused or failed, or it could not be reached. */
	apiError: 1,
	/** 3: a person must approve or pay first (the answer holds the link). */
	approvalRequired: 3,
	/** 0: the command did what it was asked. */
	ok: 0,
	/** 2: the command line was wrong or a setting is missing. Nothing was sent. */
	usage: 2,
} as const;

/** API error codes that mean "a person has to act before this can go on". */
const APPROVAL_CODES = new Set([
	"approval_required",
	"checkout_required",
	"over_key_limit",
	"wallet_insufficient",
]);

/** A wrong command line or a missing setting. */
export class UsageError extends Error {
	override name = "UsageError";
}

export interface CliError {
	code: string;
	/** A payment or approval link for a person to open. */
	link?: string;
	message: string;
	/** What to do instead, when there is something. */
	next?: string;
}

function detailsOf(error: ApiError): Record<string, unknown> {
	return typeof error.details === "object" && error.details !== null
		? (error.details as Record<string, unknown>)
		: {};
}

/**
 * A setting the SDK refused before sending anything, such as a base URL that
 * is not a URL. Timeouts and lost connections are not: a request was tried.
 */
function isSetupError(error: unknown): error is AlchemyError {
	return (
		error instanceof AlchemyError &&
		!(error instanceof ApiError) &&
		!(error instanceof ConnectionError) &&
		!(error instanceof TimeoutError)
	);
}

/** The exit code for an error thrown by a command. */
export function exitCodeFor(error: unknown): number {
	if (error instanceof UsageError || isSetupError(error)) {
		return EXIT_CODES.usage;
	}
	if (error instanceof ApiError && APPROVAL_CODES.has(error.code)) {
		return EXIT_CODES.approvalRequired;
	}
	return EXIT_CODES.apiError;
}

/** `{ code, message, next?, link? }` for an error thrown by a command. */
export function describeCliError(error: unknown): CliError {
	if (error instanceof UsageError || isSetupError(error)) {
		return {
			code: "usage_error",
			message: error.message,
			next: 'Run "alchemy-sdk --help".',
		};
	}
	if (error instanceof ApiError) {
		const details = detailsOf(error);
		const link = [details.approvalUrl, details.checkoutUrl].find(
			(value): value is string =>
				typeof value === "string" && value.startsWith("https://")
		);
		const next = typeof details.next === "string" ? details.next : undefined;
		return {
			code: error.code,
			...(link ? { link } : {}),
			message: error.message,
			...(next ? { next } : {}),
		};
	}
	if (error instanceof TimeoutError) {
		return { code: "timeout", message: error.message, next: "Try again." };
	}
	if (error instanceof ConnectionError) {
		return {
			code: "connection_error",
			message: error.message,
			next: "Check ALCHEMY_API_URL and the network, then try again.",
		};
	}
	return {
		code: "error",
		message: error instanceof Error ? error.message : String(error),
	};
}

/** JSON output: when asked for, or when stdout is not a terminal. */
export function wantsJson(flag: boolean, stdoutIsTty: boolean | undefined) {
	return flag || stdoutIsTty !== true;
}

/**
 * What the CLI prints for a failed command. In JSON mode it is one document
 * on stdout (`{ "error": { code, message, next?, link? } }`) so an agent
 * reads the same stream as on success; in text mode it is plain lines on
 * stderr.
 */
export function formatCliError(
	error: unknown,
	json: boolean
): { stream: "stderr" | "stdout"; text: string } {
	const described = describeCliError(error);
	if (json) {
		return {
			stream: "stdout",
			text: JSON.stringify({ error: described }, null, 2),
		};
	}
	const lines = [`Error: ${described.message}`];
	if (described.link) {
		lines.push(`Open this link: ${described.link}`);
	}
	if (described.next) {
		lines.push(described.next);
	}
	return { stream: "stderr", text: lines.join("\n") };
}
