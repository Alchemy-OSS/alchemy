import { type Context, Hono } from "hono";

import { clientIp, rateLimitKey } from "../lib/client-ip";
import { notFound, tooManyRequests } from "../lib/errors";
import { TokenBucketLimiter } from "../lib/rate-limit";
import { extendRequestTimeout } from "../lib/request-timeout";
import { FASTDL_KEY, FASTDL_ROUTE } from "../services/fastdl/service";
import { isPublicPath } from "../services/public-files/paths";
import {
	type ByteRange,
	RangeNotSatisfiableError,
} from "../services/public-files/types";
import type { AppDeps } from "../types";

/** A joining player asks for many small files, one after the other. */
const DOWNLOADS = { capacity: 600, refillPerSecond: 10 };
/** A big map on a slow line. */
const DOWNLOAD_TIMEOUT_MS = 60 * 60_000;
const SINGLE_RANGE = /^bytes=(\d*)-(\d*)$/;

/**
 * The one range of a `Range` header. Null for none and for several, which
 * are answered with the whole file, as the standard allows.
 */
export function parseRange(
	header: string | undefined,
	totalBytes: number
): ByteRange | null {
	const match = SINGLE_RANGE.exec(header ?? "");
	if (!(match && (match[1] || match[2]))) {
		return null;
	}
	if (!match[1]) {
		const length = Number(match[2]);
		if (length === 0) {
			throw new RangeNotSatisfiableError(totalBytes);
		}
		return { end: totalBytes - 1, start: Math.max(0, totalBytes - length) };
	}
	const start = Number(match[1]);
	const end = match[2] ? Number(match[2]) : totalBytes - 1;
	if (match[2] && end < start) {
		return null;
	}
	if (start >= totalBytes) {
		throw new RangeNotSatisfiableError(totalBytes);
	}
	return { end: Math.min(end, totalBytes - 1), start };
}

/** The file asked for, decoded once from the address; null when it is no clean path. */
function requestedPath(c: Context, key: string): string | null {
	const prefix = `${FASTDL_ROUTE}/${key}/`;
	const { pathname } = new URL(c.req.url);
	if (!pathname.startsWith(prefix)) {
		return null;
	}
	try {
		const path = decodeURIComponent(pathname.slice(prefix.length));
		return isPublicPath(path) ? path : null;
	} catch {
		return null;
	}
}

const missing = () => notFound("No such file");

/**
 * `GET /fastdl/<key>/<path>`: the published files of a server with FastDL
 * on, for the players' games. No sign-in and no cookies: the files are what
 * every player of the server gets anyway. Only a file on the server's
 * record is served, always as a plain download.
 */
export function createFastDlFileRoutes(deps: AppDeps) {
	const app = new Hono();
	const downloads = new TokenBucketLimiter(DOWNLOADS);

	app.get(`${FASTDL_ROUTE}/:key/*`, async (c) => {
		const wait = downloads.take(rateLimitKey(clientIp(c)));
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
		const key = c.req.param("key");
		const path = FASTDL_KEY.test(key) ? requestedPath(c, key) : null;
		const file = path ? await deps.fastDl?.delivery(key, path) : null;
		if (!file) {
			throw missing();
		}
		const headers: Record<string, string> = {
			"Accept-Ranges": "bytes",
			"Cache-Control": "public, max-age=300",
			"Content-Disposition": "attachment",
			"Content-Type": "application/octet-stream",
			ETag: file.etag,
			"X-Content-Type-Options": "nosniff",
		};
		if (c.req.header("if-none-match") === file.etag) {
			return c.body(null, 304, headers);
		}
		if (c.req.raw.method === "HEAD") {
			return c.body(null, 200, {
				...headers,
				"Content-Length": String(file.totalBytes),
			});
		}
		const condition = c.req.header("if-range");
		try {
			const range =
				condition === undefined || condition === file.etag
					? parseRange(c.req.header("range"), file.totalBytes)
					: null;
			const body = await file.open(range ?? undefined);
			if (!body) {
				throw missing();
			}
			extendRequestTimeout(c, DOWNLOAD_TIMEOUT_MS);
			return c.body(body.stream, body.range ? 206 : 200, {
				...headers,
				"Content-Length": String(body.length),
				...(body.range
					? {
							"Content-Range": `bytes ${body.range.start}-${body.range.end}/${body.totalBytes}`,
						}
					: {}),
			});
		} catch (error) {
			if (error instanceof RangeNotSatisfiableError) {
				return c.body(null, 416, {
					"Content-Range": `bytes */${error.totalBytes}`,
				});
			}
			throw error;
		}
	});

	return app;
}
