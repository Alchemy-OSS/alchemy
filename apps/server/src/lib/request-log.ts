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
 * drain: the request id and the user id (an id only) of the request, and no
 * token in the path.
 */
export function enrichRequestEvent(ctx: EnrichContext): void {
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
