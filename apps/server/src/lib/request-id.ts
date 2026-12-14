import { REQUEST_ID_HEADER, resolveRequestId } from "@alchemy/shared/tracing";
import type { Context, MiddlewareHandler } from "hono";

import type { AppEnv } from "../types";
import { runWithRequestContext } from "./request-context";

/** Put the id on a response whose headers are fixed (a proxied `fetch` answer). */
function stampResponse(c: Context<AppEnv>, id: string): void {
	const { res } = c;
	if (!res || res.headers.get(REQUEST_ID_HEADER) === id) {
		return;
	}
	try {
		res.headers.set(REQUEST_ID_HEADER, id);
	} catch {
		// Immutable headers: answer with a copy that carries the id.
		if (res.status === 101) {
			return;
		}
		const headers = new Headers(res.headers);
		headers.set(REQUEST_ID_HEADER, id);
		c.res = new Response(res.body, {
			headers,
			status: res.status,
			statusText: res.statusText,
		});
	}
}

/**
 * The request id of every API request: the caller's `x-request-id` when it
 * is well formed, else a new one. It is returned in the response (also on
 * errors) and is the request context the logger reads, so every log line of
 * the request carries it. Register it first.
 */
export function requestId(): MiddlewareHandler<AppEnv> {
	return async (c, next) => {
		const id = resolveRequestId(c.req.header(REQUEST_ID_HEADER));
		c.set("requestId", id);
		c.header(REQUEST_ID_HEADER, id);
		await runWithRequestContext({ requestId: id }, next);
		stampResponse(c, id);
	};
}
