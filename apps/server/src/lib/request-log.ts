import type { EnrichContext } from "evlog";

import { currentRequestContext } from "./request-context";

/** Path segments that carry a live secret (password reset / invite tokens). */
const SECRET_PATH = /^(\/api\/auth\/reset-password|\/api\/invites)\/[^/]+/;

/**
 * v6: replace the token in secret-bearing paths before an event reaches the
 * journal or any log drain (`/api/invites/<token>/accept` →
 * `/api/invites/[redacted]/accept`).
 */
export function redactSecretPath(path: string): string {
	return path.replace(SECRET_PATH, "$1/[redacted]");
}

/**
 * Runs on every request's wide event before the journal output and every
 * drain: the request id and the user id (an id only) of the request, no
 * token in the path, and a refused request as a warning.
 */
export function enrichRequestEvent(ctx: EnrichContext): void {
	// evlog marks every thrown error as an error. A 4xx answer (signed out,
	// not found, bad input) is the API working as it should.
	const status = ctx.response?.status;
	if (ctx.event.level === "error" && status && status >= 400 && status < 500) {
		ctx.event.level = "warn";
	}
	const context = currentRequestContext();
	if (context) {
		ctx.event.requestId = context.requestId;
		if (ctx.request) {
			ctx.request.requestId = context.requestId;
		}
		if (context.userId && !ctx.event.userId) {
			ctx.event.userId = context.userId;
		}
	}
	if (typeof ctx.event.path === "string") {
		ctx.event.path = redactSecretPath(ctx.event.path);
	}
	if (ctx.request?.path) {
		ctx.request.path = redactSecretPath(ctx.request.path);
	}
}
