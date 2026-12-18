import { ClientError } from "@alchemy/db/models/client-error.model";
import {
	CLIENT_ERROR_MAX_BYTES,
	ClientErrorReportSchema,
} from "@alchemy/shared/client-error-report";
import {
	isValidRequestId,
	pageWithoutSecrets,
	scrubSecrets,
	stripUrlQuery,
} from "@alchemy/shared/tracing";
import { Hono } from "hono";
import mongoose from "mongoose";

import { clientIp, rateLimitKey } from "../lib/client-ip";
import { badRequest, tooManyRequests } from "../lib/errors";
import { createLogger } from "../lib/logger";
import { TokenBucketLimiter } from "../lib/rate-limit";
import { currentRequestContext } from "../lib/request-context";
import type { AppDeps, AppEnv } from "../types";

const log = createLogger("client");

/** Reports one address may send: a burst of 20, then 20 a minute. */
const REPORTS_PER_MINUTE = 20;

/** Longest stack kept in the database; the log line keeps the whole one. */
const STORED_STACK_CHARS = 4000;

interface StoredReport {
	apiRequestId?: string;
	apiStatus?: number;
	build?: string;
	errorId: string;
	kind: string;
	message?: string;
	page?: string;
	stack?: string;
	userAgent?: string;
	userId: string;
}

/**
 * #98: keep a signed-in person's error report in `client_errors` (30-day
 * TTL), so the id on their error screen can be looked up after a release
 * replaced the API container and its logs. Skipped without a database
 * connection; a failed write only logs.
 */
export async function storeClientError(report: StoredReport): Promise<void> {
	if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected) {
		return;
	}
	try {
		await ClientError.create({
			...report,
			at: new Date(),
			stack: report.stack?.slice(0, STORED_STACK_CHARS),
		});
	} catch (error) {
		log.warn("client error not stored", {
			error: error instanceof Error ? error.message : String(error),
			errorId: report.errorId,
		});
	}
}

/** A page address for the logs: no query, hash or token segment. */
export function pageForLog(url: string | undefined): string | undefined {
	if (!url) {
		return undefined;
	}
	try {
		const parsed = new URL(stripUrlQuery(url));
		return `${parsed.origin}${pageWithoutSecrets(parsed.pathname)}`;
	} catch {
		return undefined;
	}
}

/**
 * `POST /client-errors` (v8): the web app reports an error it showed, with
 * the error id the person sees, so a pasted id finds the log line. The user
 * id comes from the session cookie (the identification middleware), never
 * from the body. A not-found page is `info`; any other report is `error`
 * (and so reaches the Sentry drain when one is configured) only when it comes
 * from a signed-in session. Anyone can post here, so an anonymous report is
 * `warn` and cannot raise error alerts (#90, L9).
 */
export function createClientErrorRoutes(_deps: AppDeps) {
	const app = new Hono<AppEnv>();
	const limiter = new TokenBucketLimiter({
		capacity: REPORTS_PER_MINUTE,
		refillPerSecond: REPORTS_PER_MINUTE / 60,
	});

	app.post("/client-errors", async (c) => {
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
		} else if (fields.userId) {
			log.error("client error", fields);
			await storeClientError({ ...fields, userId: fields.userId });
		} else {
			log.warn("client error (signed out)", fields);
		}
		return c.body(null, 204);
	});

	return app;
}
