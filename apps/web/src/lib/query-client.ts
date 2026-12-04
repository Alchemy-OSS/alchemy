import { QueryClient } from "@tanstack/react-query";

import { ApiRequestError } from "@/lib/api-request";

/**
 * How long an answer counts as fresh unless a query sets its own time.
 *
 * Long enough that switching panel tabs, or going back to the dashboard,
 * shows what the browser already holds without asking the API again. What
 * changes in the meantime reaches the cache another way: the live socket
 * writes server state, jobs, backups, players and schedules into it, every
 * mutation updates or invalidates the keys it touches, and the views that
 * must follow a change poll on their own interval (polling does not depend
 * on freshness). An invalidated query refetches on its next mount however
 * fresh it was.
 */
export const QUERY_FRESH_MS = 30_000;

/**
 * File listings: the game writes files and nothing pushes those changes, so a
 * listing is fresh for a short while only. Long enough for a quick switch to
 * another tab and back.
 */
export const FILES_FRESH_MS = 10_000;

/** Failed reads are retried this many times, except client errors (4xx). */
export const QUERY_RETRIES = 2;

/** Never retry auth, permission, not-found or other client errors. */
export function shouldRetryQuery(
	failureCount: number,
	error: unknown
): boolean {
	if (
		error instanceof ApiRequestError &&
		error.status >= 400 &&
		error.status < 500
	) {
		return false;
	}
	return failureCount < QUERY_RETRIES;
}

/** The browser's query client: one per page load, never shared between users. */
export function makeQueryClient(): QueryClient {
	return new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: {
				refetchOnWindowFocus: true,
				retry: shouldRetryQuery,
				staleTime: QUERY_FRESH_MS,
			},
		},
	});
}
