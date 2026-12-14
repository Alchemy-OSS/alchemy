import {
	CLIENT_ERROR_MAX_BYTES,
	ClientErrorReportSchema,
} from "@alchemy/shared/client-error-report";
import {
	isValidRequestId,
	scrubSecrets,
	stripUrlQuery,
} from "@alchemy/shared/tracing";
import { Hono } from "hono";

import { clientIp, rateLimitKey } from "../lib/client-ip";
import { badRequest, tooManyRequests } from "../lib/errors";
import { createLogger } from "../lib/logger";
import { TokenBucketLimiter } from "../lib/rate-limit";
import { currentRequestContext } from "../lib/request-context";
import { redactSecretPath } from "../lib/request-log";
import type { AppDeps, AppEnv } from "../types";

const log = createLogger("client");

/** Reports one address may send: a burst of 20, then 20 a minute. */
const REPORTS_PER_MINUTE = 20;

/** Web page paths that carry a live secret (`/invite/<token>`). */
const PAGE_SECRET_PATH = /^\/invite\/[^/]+/;

/** A page address for the logs: no query, hash or token segment. */
export function pageForLog(url: string | undefined): string | undefined {
	if (!url) {
		return undefined;
	}
	const bare = stripUrlQuery(url);
	try {
		const parsed = new URL(bare);
		const path = redactSecretPath(parsed.pathname).replace(
			PAGE_SECRET_PATH,
			"/invite/[redacted]"
		);
		return `${parsed.origin}${path}`;
	} catch {
		return undefined;
	}
}

/**
 * `POST /api/client-errors` (v8): the web app reports an error it showed, with
 * the error id the person sees, so a pasted id finds the log line. The user
 * id comes from the session cookie (the identification middleware), never
 * from the body. A not-found page is `info`, everything else `error` (and so
 * reaches the Sentry drain when one is configured).
 */
export function createClientErrorRoutes(_deps: AppDeps) {
	const app = new Hono<AppEnv>();
	const limiter = new TokenBucketLimiter({
		capacity: REPORTS_PER_MINUTE,
		refillPerSecond: REPORTS_PER_MINUTE / 60,
	});

	app.post("/api/client-errors", async (c) => {
		const wait = limiter.take(rateLimitKey(clientIp(c)));
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
		const text = await c.req.text();
		if (text.length > CLIENT_ERROR_MAX_BYTES) {
			throw badRequest("Report too large");
		}
		let body: unknown = null;
		try {
			body = JSON.parse(text);
		} catch {
			throw badRequest("Invalid report");
		}
		const parsed = ClientErrorReportSchema.safeParse(body);
		if (!parsed.success) {
			throw badRequest("Invalid report");
		}
		const report = parsed.data;
		const fields = {
			apiRequestId: isValidRequestId(report.requestId)
				? report.requestId
				: undefined,
			apiStatus: report.status,
			build: report.build,
			errorId: report.errorId,
			kind: report.kind,
			message: scrubSecrets(report.message),
			page: pageForLog(report.url),
			stack: report.stack ? scrubSecrets(report.stack) : undefined,
			userAgent: c.req.header("user-agent")?.slice(0, 300),
			userId: currentRequestContext()?.userId,
		};
		if (report.kind === "not_found") {
			log.info("client page not found", fields);
		} else {
			log.error("client error", fields);
		}
		return c.body(null, 204);
	});

	return app;
}
