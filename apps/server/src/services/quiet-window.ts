import { Schedule } from "@alchemy/db/models/schedule.model";
import { ServerMetric } from "@alchemy/db/models/server-metric.model";
import {
	type MetricsInsights,
	QUIET_WINDOW_MIN_DAYS,
	suggestQuietWindow,
} from "@alchemy/shared/metrics";
import type { Types } from "mongoose";

import { LruCache } from "../lib/lru-cache";

type QuietWindow = MetricsInsights["hibernateSchedule"];

const HOUR_MS = 60 * 60_000;
const WEEK_MS = 7 * 24 * HOUR_MS;
const CACHE_ENTRIES = 2000;

/** Hour of day (0-23) of `date` in `timezone` (UTC when unknown). */
export function localHour(date: Date, timezone: string): number {
	try {
		return (
			Number(
				new Intl.DateTimeFormat("en-US", {
					hour: "numeric",
					hourCycle: "h23",
					timeZone: timezone,
				}).format(date)
			) % 24
		);
	} catch {
		return date.getUTCHours();
	}
}

/** The daily hours nobody played over the last week, if there are any. */
async function findQuietWindow(
	serverId: Types.ObjectId,
	now: Date
): Promise<QuietWindow> {
	const samples = await ServerMetric.find({
		at: { $gte: new Date(now.getTime() - WEEK_MS) },
		playersMax: { $ne: null },
		serverId,
	})
		.select({ at: 1, playersMax: 1 })
		.lean()
		.exec();
	const days = new Set(
		samples.map((s) => new Date(s.at).toISOString().slice(0, 10))
	);
	if (days.size < QUIET_WINDOW_MIN_DAYS) {
		return null;
	}
	const schedule = await Schedule.findOne({ serverId })
		.sort({ createdAt: -1 })
		.select({ timezone: 1 })
		.lean()
		.exec();
	const timezone = schedule?.timezone || "UTC";
	const hourly = new Array<number>(24).fill(0);
	const seen = new Array<boolean>(24).fill(false);
	for (const sample of samples) {
		const hour = localHour(new Date(sample.at), timezone);
		seen[hour] = true;
		hourly[hour] = Math.max(hourly[hour] ?? 0, sample.playersMax ?? 0);
	}
	// Hours never observed (server asleep) count as quiet.
	const window = suggestQuietWindow(hourly);
	return window && seen.some(Boolean) ? { ...window, timezone } : null;
}

/**
 * The hibernate-schedule suggestion of each server, kept for an hour. It
 * reads up to 10,080 samples (a week of minutes) and hardly changes within
 * the hour, while an open panel asks for metrics again and again (#56).
 */
export class QuietWindows {
	private readonly cache = new LruCache<QuietWindow>(CACHE_ENTRIES);

	async of(serverId: Types.ObjectId, now: Date): Promise<QuietWindow> {
		const key = serverId.toString();
		const cached = this.cache.get(key);
		if (cached !== undefined) {
			return cached;
		}
		const found = await findQuietWindow(serverId, now);
		this.cache.set(key, found, HOUR_MS);
		return found;
	}
}
