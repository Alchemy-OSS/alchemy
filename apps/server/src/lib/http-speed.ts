import type { Context, MiddlewareHandler } from "hono";
import { compress } from "hono/compress";
import { endTime, startTime, timing } from "hono/timing";

import type { AppEnv } from "../types";

/** JSON answers (the panel's reads); downloads, streams and sockets are left alone. */
const JSON_CONTENT_TYPE = /^\s*application\/json(?:[;\s]|$)/i;

/**
 * gzip for JSON answers when the client accepts it (browsers and the
 * fetch of Bun and Node all do). A server list or a file opened in the
 * editor shrinks several times, which saves round trips on far clients
 * (a TCP window carries about 14 KB per round trip at first).
 */
export function compressJson(): MiddlewareHandler {
	return compress({ contentTypeFilter: JSON_CONTENT_TYPE, encoding: "gzip" });
}

/**
 * `Server-Timing` on every API answer (`total`, plus the steps timed with
 * {@link timed}), readable by the panel's origin through
 * `Timing-Allow-Origin`, so the time spent on the server can be told
 * apart from the time on the wire.
 */
export function serverTiming(
	allowedOrigin: (origin: string) => boolean
): MiddlewareHandler {
	return timing({
		crossOrigin: (c) => {
			const origin = c.req.header("origin");
			return origin && allowedOrigin(origin) ? origin : false;
		},
		totalDescription: "Total",
	});
}

/** Steps reported in `Server-Timing`. */
export type TimedStep = "api_key" | "auth" | "deletion_check";

/**
 * Run `work` and report its duration as `step` in `Server-Timing`
 * (just runs it when the timing middleware is not mounted, e.g. a route
 * group tested on its own).
 */
export async function timed<T>(
	c: Context<AppEnv>,
	step: TimedStep,
	work: () => Promise<T>
): Promise<T> {
	if (!c.get("metric")) {
		return await work();
	}
	startTime(c, step);
	try {
		return await work();
	} finally {
		endTime(c, step);
	}
}
