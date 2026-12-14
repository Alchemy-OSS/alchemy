import { z } from "zod";

/**
 * What the web app tells the API when something failed on a person's
 * screen (`POST /api/client-errors`), so the error id shown to them can be
 * found in the logs. No account details are sent: the API reads the signed
 * in user id from the session cookie itself.
 */

/** Largest body the API accepts for a report. */
export const CLIENT_ERROR_MAX_BYTES = 16 * 1024;

export const CLIENT_ERROR_KINDS = [
	/** An error thrown in the page (`window.onerror`). */
	"error",
	/** A promise rejected and nobody handled it. */
	"unhandledrejection",
	/** A React error boundary caught it (the error page was shown). */
	"boundary",
	/** The 404 page was shown. */
	"not_found",
	/** An API call failed and its error was shown in a toast. */
	"api",
] as const;
export type ClientErrorKind = (typeof CLIENT_ERROR_KINDS)[number];

export const ClientErrorReportSchema = z.object({
	/** Build (commit) the page runs. */
	build: z.string().max(40).optional(),
	/** The short id the person sees. */
	errorId: z.string().regex(/^[A-Za-z0-9-]{4,40}$/),
	kind: z.enum(CLIENT_ERROR_KINDS),
	message: z.string().max(1000),
	/** `x-request-id` of the failed API call (kind `api`). */
	requestId: z.string().max(64).optional(),
	stack: z.string().max(8000).optional(),
	/** HTTP status of the failed API call (kind `api`). */
	status: z.number().int().min(0).max(999).optional(),
	/** Page address; the API drops the query string. */
	url: z.string().max(500).optional(),
});
export type ClientErrorReport = z.infer<typeof ClientErrorReportSchema>;
