import { PlatformStatusSample } from "@alchemy/db/models/platform-status-sample.model";
import {
	type ComponentStatus,
	PLATFORM_STATUS_CACHE_SECONDS,
	type PlatformStatusDto,
	platformStatusFromHealth,
	STATUS_HISTORY_DAYS,
	type UptimeDay,
	worstStatus,
} from "@alchemy/shared/observability";
import { Effect } from "effect";
import { Hono } from "hono";

import { attempt } from "../effect/errors";
import { effectRoutes, HonoContext } from "../effect/hono";
import { Deps, Logger } from "../effect/services";
import { errorMessage } from "../lib/logger";
import type { AppDeps, AppEnv } from "../types";
import { readiness } from "./health";

const DAY_MS = 24 * 60 * 60_000;

/** `YYYY-MM-DD` (UTC). */
function dayOf(date: Date): string {
	return date.toISOString().slice(0, 10);
}

interface DayAggregate {
	_id: string;
	operational: number;
	statuses: ComponentStatus[];
	total: number;
}

/**
 * v6 L12: daily uptime over the last `STATUS_HISTORY_DAYS` days (oldest
 * first, today included): the share of watchdog samples whose overall
 * status was operational, and the worst status seen. Days without samples
 * are null. Null overall when nothing was ever recorded.
 */
export async function statusHistory(
	now = new Date(),
	days = STATUS_HISTORY_DAYS
): Promise<UptimeDay[] | null> {
	const today = Date.UTC(
		now.getUTCFullYear(),
		now.getUTCMonth(),
		now.getUTCDate()
	);
	const since = new Date(today - (days - 1) * DAY_MS);
	const rows = await PlatformStatusSample.aggregate<DayAggregate>([
		{ $match: { at: { $gte: since } } },
		{
			$group: {
				_id: { $dateToString: { date: "$at", format: "%Y-%m-%d" } },
				operational: {
					$sum: { $cond: [{ $eq: ["$status", "operational"] }, 1, 0] },
				},
				statuses: { $addToSet: "$status" },
				total: { $sum: 1 },
			},
		},
	]).exec();
	if (rows.length === 0) {
		return null;
	}
	const byDay = new Map(rows.map((row) => [row._id, row]));
	const history: UptimeDay[] = [];
	for (let index = 0; index < days; index += 1) {
		const date = dayOf(new Date(since.getTime() + index * DAY_MS));
		const row = byDay.get(date);
		history.push(
			row && row.total > 0
				? {
						date,
						uptimePct:
							Math.round((row.operational / row.total) * 100 * 100) / 100,
						worst: row.statuses.reduce<ComponentStatus>(
							(worst, status) => worstStatus(worst, status),
							"operational"
						),
					}
				: { date, uptimePct: null, worst: null }
		);
	}
	return history;
}

/**
 * `GET /api/status` (v6 L12, public): cached per instance for 30 s, as an
 * Effect.
 */
export function createStatusRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();
	const routes = effectRoutes(deps);
	let cached: { at: number; body: PlatformStatusDto } | null = null;
	app.get(
		"/api/status",
		routes.handle(
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const log = (yield* Logger).forScope("routes.status");
				const services = yield* Deps;
				const now = Date.now();
				if (
					!cached ||
					now - cached.at >= PLATFORM_STATUS_CACHE_SECONDS * 1000
				) {
					const health = yield* attempt(() => readiness(services));
					const status = platformStatusFromHealth(health);
					let history: UptimeDay[] | null = null;
					if (health.mongo.ok) {
						history = yield* attempt(() =>
							statusHistory().catch((error) => {
								log.warn("status history failed", {
									error: errorMessage(error),
								});
								return null;
							})
						);
					}
					cached = {
						at: now,
						body: history ? { ...status, history } : status,
					};
				}
				c.header(
					"Cache-Control",
					`public, max-age=${PLATFORM_STATUS_CACHE_SECONDS}`
				);
				return c.json(cached.body);
			})
		)
	);
	return app;
}
