import type {
	ClientErrorKind,
	ClientErrorReport,
} from "@alchemy/shared/client-error-report";
import {
	formatErrorReport,
	newErrorId,
	pageWithoutSecrets,
	scrubSecrets,
	shortErrorId,
} from "@alchemy/shared/tracing";

import { BUILD_ID } from "./build-version";

/**
 * What a person sees and copies when something fails: a short error id and
 * the build, and (when the browser can) a report to the API so the id finds
 * the log line. Reports carry no account details; the API reads the signed
 * in user from the session cookie.
 */

/** Reports one page sends before it stops (a render loop must not flood). */
export const MAX_REPORTS_PER_PAGE = 10;

const sent = new Set<string>();

/** The API failure whose toast may still be on screen. */
interface ApiFailure {
	at: number;
	message: string;
	requestId: string;
	status: number;
}

/** A toast shows within this long after the failure it describes. */
const API_FAILURE_WINDOW_MS = 30_000;

let lastApiFailure: ApiFailure | null = null;

/** Remember a failed API call (called by the API client). */
export function recordApiFailure(failure: Omit<ApiFailure, "at">): void {
	lastApiFailure = { ...failure, at: Date.now() };
}

/**
 * Whether a toast text shows the API error `apiMessage`: the message itself,
 * or the message after a prefix such as `Could not save: ` (most call sites
 * put what failed first).
 */
function toastShowsMessage(toastText: string, apiMessage: string): boolean {
	return (
		apiMessage.length > 0 &&
		(toastText === apiMessage || toastText.endsWith(`: ${apiMessage}`))
	);
}

/** The recent API failure that matches `message`, if there is one. */
export function recentApiFailure(
	message: string,
	now = Date.now()
): ApiFailure | null {
	const failure = lastApiFailure;
	if (!failure || now - failure.at > API_FAILURE_WINDOW_MS) {
		return null;
	}
	return toastShowsMessage(message, failure.message) ? failure : null;
}

/** The error id of an error thrown in React (Next adds `digest`). */
export function errorIdOf(error: unknown): string {
	if (
		error instanceof Error &&
		"digest" in error &&
		typeof error.digest === "string" &&
		error.digest.length > 0
	) {
		return error.digest;
	}
	return newErrorId();
}

/** The id shown for a failed API call: the request id, shortened. */
export function apiErrorId(requestId: string): string {
	return shortErrorId(requestId);
}

/**
 * The text a person pastes into a report. Its page line has no query, hash
 * or invite / password reset token (the same rule the API logs by).
 */
export function reportText(input: {
	errorId: string;
	requestId?: string;
}): string {
	return formatErrorReport({
		errorId: input.errorId,
		page:
			typeof window === "undefined"
				? undefined
				: pageWithoutSecrets(window.location.href),
		requestId: input.requestId,
		time: new Date(),
		version: BUILD_ID,
	});
}

function errorMessage(error: unknown): string {
	if (error instanceof Error) {
		return `${error.name}: ${error.message}`;
	}
	return typeof error === "string" ? error : "Unknown error";
}

/** Send a report to the API. Never throws; each id is sent once. */
export function reportClientError(input: {
	error?: unknown;
	errorId: string;
	kind: ClientErrorKind;
	message?: string;
	requestId?: string;
	serverUrl: string;
	status?: number;
}): void {
	if (
		typeof window === "undefined" ||
		sent.has(input.errorId) ||
		sent.size >= MAX_REPORTS_PER_PAGE
	) {
		return;
	}
	sent.add(input.errorId);
	const stack = input.error instanceof Error ? input.error.stack : undefined;
	const text = input.message ?? errorMessage(input.error);
	const report: ClientErrorReport = {
		build: BUILD_ID || undefined,
		errorId: input.errorId,
		kind: input.kind,
		message: scrubSecrets(text).slice(0, 1000),
		requestId: input.requestId,
		stack: stack ? scrubSecrets(stack).slice(0, 8000) : undefined,
		status: input.status,
		url: pageWithoutSecrets(window.location.href).slice(0, 500),
	};
	// text/plain keeps this a simple request: no CORS preflight.
	fetch(`${input.serverUrl}/client-errors`, {
		body: JSON.stringify(report),
		credentials: "include",
		headers: { "Content-Type": "text/plain" },
		keepalive: true,
		method: "POST",
	}).catch(() => undefined);
}

/** Forget what was sent (tests). */
export function resetErrorReports(): void {
	sent.clear();
	lastApiFailure = null;
}
