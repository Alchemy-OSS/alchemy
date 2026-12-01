import { UsageRecord } from "@alchemy/db/models/usage-record.model";

import { type OpsEvent, sendOpsEvent } from "../services/platform-watchdog";
import type { AppDeps } from "../types";

/**
 * Money review #4: usage buckets are retried without an age limit (with
 * the outbox's capped backoff), so a bucket that stays unsent means Polar
 * keeps refusing it or cannot be reached. Operators are alerted once a
 * bucket is this old.
 */
export const STALE_USAGE_ALERT_MS = 3 * 24 * 60 * 60_000;

/** Ops event key of the alert. */
export const STALE_USAGE_KEY = "usage_unsent";

/** Unsent buckets older than the alert age. */
export interface StaleUsage {
	count: number;
	oldest: Date | null;
}

export interface StaleUsageDeps {
	find: (before: Date) => Promise<StaleUsage>;
	send: (event: OpsEvent) => Promise<void>;
}

/**
 * The maintenance chore: alert operators when unsent usage is older than
 * {@link STALE_USAGE_ALERT_MS}, at most once per UTC day per process.
 */
export function staleUsageAlert(
	deps: StaleUsageDeps
): (now?: Date) => Promise<boolean> {
	let alertedDay: string | null = null;
	return async (now = new Date()) => {
		const day = now.toISOString().slice(0, 10);
		if (alertedDay === day) {
			return false;
		}
		const stale = await deps.find(
			new Date(now.getTime() - STALE_USAGE_ALERT_MS)
		);
		if (stale.count === 0) {
			return false;
		}
		const since = stale.oldest
			? ` The oldest is from ${stale.oldest.toISOString()}.`
			: "";
		await deps.send({
			key: STALE_USAGE_KEY,
			message: `${stale.count} usage bucket(s) older than 3 days are still not reported to Polar.${since} They are retried every few hours; check the usage_record lastError field and Polar's meters and events.`,
			title: "Usage not reported to Polar",
		});
		alertedDay = day;
		return true;
	};
}

/** Production wiring: unsent buckets in Mongo, alerts through the ops channels. */
export function staleUsageDeps(
	deps: Pick<AppDeps, "capacity" | "config">
): StaleUsageDeps {
	return {
		find: async (before) => {
			const filter = {
				periodStart: { $lt: before },
				status: "pending" as const,
			};
			const [count, oldest] = await Promise.all([
				UsageRecord.countDocuments(filter).exec(),
				UsageRecord.findOne(filter)
					.sort({ periodStart: 1 })
					.select({ periodStart: 1 })
					.lean()
					.exec(),
			]);
			return { count, oldest: oldest?.periodStart ?? null };
		},
		send: (event) =>
			sendOpsEvent(
				{
					config: deps.config,
					emailOperators: (subject, text) =>
						deps.capacity.emailOperators(subject, text),
				},
				event
			),
	};
}
