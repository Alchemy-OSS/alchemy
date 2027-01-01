import type { PolarClient } from "@alchemy/auth/lib/payments";
import {
	AccountAddon,
	type AccountAddonLean,
} from "@alchemy/db/models/account-addon.model";
import {
	UsageMinimum,
	type UsageMinimumFields,
} from "@alchemy/db/models/usage-minimum.model";
import {
	UsageRecord,
	type UsageRecordFields,
} from "@alchemy/db/models/usage-record.model";
import { planInLocation, zoneLocation } from "@alchemy/shared/location-prices";
import {
	getPlan,
	PRICE_ZONES,
	type PriceZoneId,
	priceZoneOf,
	USAGE_MINIMUM_EVENT_NAME,
	USAGE_MINIMUM_MONTHLY_CENTS,
	usageRateCents,
} from "@alchemy/shared/plans";
import type { Types } from "mongoose";

import { ADDON_METERS } from "../addons/meters";
import { createLogger, errorMessage } from "../lib/logger";
import {
	accountAddonCentsByUser,
	accountAddonRangeCents,
} from "./account-addon-store";
import {
	type LeavingAccounts,
	leavingAccounts,
	serverRest,
} from "./usage-ending";
import { bucketZone, serverLocations } from "./usage-zones";

const log = createLogger("billing.usage-minimum");

/** A month is settled this long after it ended (late meter ticks). */
export const SETTLE_AFTER_MONTH_END_MS = 60 * 60_000;
/** Shortfall rows ingested per call. */
const MINIMUM_BATCH = 100;
/** Retry backoff after a failed ingest: 30 min · 2^attempts, capped at 12 h. */
export const BACKOFF_BASE_MS = 30 * 60_000;
export const BACKOFF_MAX_MS = 12 * 60 * 60_000;

/** `YYYY-MM` (UTC) of a date. */
export function monthKey(date: Date): string {
	return date.toISOString().slice(0, 7);
}

/** Start (inclusive) and end (exclusive) of a `YYYY-MM` month, UTC. */
export function monthRange(month: string): { end: Date; start: Date } {
	const [year = 1970, mon = 1] = month.split("-").map(Number);
	return {
		end: new Date(Date.UTC(year, mon, 1)),
		start: new Date(Date.UTC(year, mon - 1, 1)),
	};
}

/** The month before the one containing `now`. */
export function previousMonth(now: Date): string {
	return monthKey(
		new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
	);
}

type RecordLean = Pick<
	UsageRecordFields,
	| "minutesHibernated"
	| "minutesRunning"
	| "minutesStaticIp"
	| "planId"
	| "userId"
>;
type RecordWithServer = RecordLean & Pick<UsageRecordFields, "serverId">;

/**
 * `minutes<recordKey>` of each add-on (v5 B2: `minutesStaticIp`; then extra
 * storage and every add-on paid with the plan, in unit-minutes) with its
 * meter, whose hourly price per unit is read at use (the live price book).
 */
const ADDON_MINUTES = ADDON_METERS.map((meter) => ({
	addon: meter,
	field: `minutes${meter.recordKey}`,
}));

/**
 * Metered cents of one usage bucket (running + hibernated + add-ons), at
 * the prices of the server's price zone (`planInLocation`).
 */
export function recordCents(
	record: RecordLean,
	zone: PriceZoneId = "eu"
): number {
	const base = record.planId ? getPlan(record.planId) : undefined;
	const plan = base
		? planInLocation(base, zoneLocation(PRICE_ZONES[zone]))
		: undefined;
	let addons = 0;
	for (const { addon, field } of ADDON_MINUTES) {
		const minutes = (record as Record<string, unknown>)[field];
		addons +=
			((typeof minutes === "number" ? minutes : 0) * addon.priceHourlyCents) /
			60;
	}
	if (!plan) {
		return addons;
	}
	return (
		(record.minutesRunning * usageRateCents(plan, "running")) / 60 +
		(record.minutesHibernated * usageRateCents(plan, "hibernated")) / 60 +
		addons
	);
}

/** The shortfall to the monthly minimum (whole cents, ≥ 0). */
export function minimumShortfallCents(meteredCents: number): number {
	return Math.max(0, Math.ceil(USAGE_MINIMUM_MONTHLY_CENTS - meteredCents));
}

/**
 * v5: settle `month` (default: the previous UTC month): every user with
 * usage buckets in it whose metered usage is below
 * `USAGE_MINIMUM_MONTHLY_CENTS` gets one `usage_minimums` row with the
 * shortfall (idempotent: one row per user and month). Returns rows created.
 */
export async function settleUsageMinimums(
	now = new Date(),
	month = previousMonth(now)
): Promise<number> {
	const { end } = monthRange(month);
	// The last hour's minutes are metered on the next ticks: wait for them.
	if (end.getTime() + SETTLE_AFTER_MONTH_END_MS > now.getTime()) {
		return 0;
	}
	return await settleMonth(month);
}

/**
 * Adds the missing shortfall rows of `month`, of all users or `userIds`.
 * `rest`: cents per user that the month can still add to what is metered;
 * they are not charged as shortfall.
 */
async function settleMonth(
	month: string,
	userIds?: string[],
	rest: ReadonlyMap<string, number> = new Map()
): Promise<number> {
	const { end, start } = monthRange(month);
	const records = await UsageRecord.find({
		periodStart: { $gte: start, $lt: end },
		...(userIds ? { userId: { $in: userIds } } : {}),
	})
		.select({
			minutesHibernated: 1,
			minutesRunning: 1,
			...Object.fromEntries(ADDON_MINUTES.map(({ field }) => [field, 1])),
			planId: 1,
			serverId: 1,
			userId: 1,
		})
		.lean<RecordWithServer[]>()
		.exec();
	const locations = await serverLocations(
		records.map((record) => record.serverId)
	);
	const byUser = new Map<string, number>();
	for (const record of records) {
		byUser.set(
			record.userId,
			(byUser.get(record.userId) ?? 0) +
				recordCents(record, bucketZone(locations, record.serverId))
		);
	}
	// Account add-ons (priority support) are on the same invoice: they count
	// toward the minimum of an account that has usage buckets.
	for (const [userId, cents] of await accountAddonCentsByUser(start, end)) {
		const metered = byUser.get(userId);
		if (metered !== undefined) {
			byUser.set(userId, metered + cents);
		}
	}
	let created = 0;
	for (const [userId, metered] of byUser) {
		const shortfall = minimumShortfallCents(metered + (rest.get(userId) ?? 0));
		if (shortfall <= 0) {
			continue;
		}
		const result = await UsageMinimum.updateOne(
			{ month, userId },
			{
				$setOnInsert: {
					meteredCents: Math.round(metered * 100) / 100,
					month,
					shortfallCents: shortfall,
					status: "pending",
					userId,
				},
			},
			{ upsert: true }
		).exec();
		created += result.upsertedCount;
	}
	return created;
}

/**
 * #241: cents per user that `servers` and the account add-ons of their
 * owners can still add to `month` before the subscription ends (`endsAt`).
 */
async function restCentsByUser(
	month: string,
	{ endsAt, servers }: LeavingAccounts,
	now: Date
): Promise<Map<string, number>> {
	const { end, start } = monthRange(month);
	const until = (userId: string) =>
		Math.min(endsAt.get(userId) ?? 0, end.getTime());
	const rest = new Map<string, number>();
	const add = (userId: string, cents: number) =>
		rest.set(userId, (rest.get(userId) ?? 0) + cents);
	for (const server of servers) {
		const usage = serverRest(server, start, until(server.userId), now);
		if (usage) {
			add(server.userId, recordCents(usage, priceZoneOf(server.location).id));
		}
	}
	const addons = await AccountAddon.find({
		accountId: { $in: [...rest.keys()] },
		status: { $in: ["active", "ended"] },
	})
		.lean<AccountAddonLean[]>()
		.exec();
	for (const row of addons) {
		const last = Math.min(
			until(row.accountId),
			row.endedAt?.getTime() ?? Number.POSITIVE_INFINITY
		);
		const unmetered = {
			...row,
			meteredThrough: new Date(last),
			startedAt: row.meteredThrough,
		};
		add(row.accountId, accountAddonRangeCents(unmetered, start, end));
	}
	return rest;
}

/**
 * #241: settles the accounts whose usage subscription ends soon, without
 * waiting for the end of the month. Polar bills usage on the subscription's
 * last invoice up to the moment it ends; a shortfall sent later is on no
 * invoice. The usage of an account without servers is final; for one that
 * still has servers, what they can use until the end is taken off. The
 * month's own settlement then finds their row. Returns rows created.
 */
export async function settleEndingAccounts(now = new Date()): Promise<number> {
	const leaving = await leavingAccounts(now);
	const userIds = [...leaving.endsAt.keys()];
	const thisMonth = monthKey(now);
	// Only a leaving account has a row before its month is over. Not sent yet
	// and no longer leaving (resumed): the month settles it as usual. The
	// event id stays the same, so Polar never counts a resend twice.
	await UsageMinimum.deleteMany({
		month: thisMonth,
		status: "pending",
		userId: { $nin: userIds },
	}).exec();
	if (userIds.length === 0) {
		return 0;
	}
	let created = 0;
	// The month before too: it is not settled yet in the hour after its end.
	for (const month of [previousMonth(now), thisMonth]) {
		const rest = await restCentsByUser(month, leaving, now);
		created += await settleMonth(month, userIds, rest);
	}
	// No backoff here: a failed report is tried again on every tick, since
	// after the end it is too late.
	await UsageMinimum.updateMany(
		{
			nextAttemptAt: { $ne: null },
			status: "pending",
			userId: { $in: userIds },
		},
		{ $set: { nextAttemptAt: null } }
	).exec();
	return created;
}

/** Ingest pending shortfalls into Polar (deduplicated by event id). */
export async function reportUsageMinimums(
	polar: PolarClient,
	now = new Date()
): Promise<number> {
	const rows = await UsageMinimum.find({
		$or: [{ nextAttemptAt: null }, { nextAttemptAt: { $lte: now } }],
		status: "pending",
	})
		.limit(MINIMUM_BATCH)
		.lean<(UsageMinimumFields & { _id: Types.ObjectId })[]>()
		.exec();
	if (rows.length === 0) {
		return 0;
	}
	const events = rows.map((row) => ({
		externalCustomerId: row.userId,
		externalId: `minimum:${row.userId}:${row.month}`,
		metadata: {
			cents: row.shortfallCents,
			meteredCents: row.meteredCents,
			month: row.month,
		},
		name: USAGE_MINIMUM_EVENT_NAME,
		timestamp: now,
	}));
	try {
		await polar.events.ingest({ events });
	} catch (error) {
		const message = errorMessage(error).slice(0, 500);
		log.error("usage minimum ingest failed", {
			error: message,
			rows: rows.length,
		});
		await UsageMinimum.bulkWrite(
			rows.map((row) => ({
				updateOne: {
					filter: { _id: row._id },
					update: {
						$inc: { attempts: 1 },
						$set: {
							lastError: message,
							nextAttemptAt: new Date(
								now.getTime() +
									Math.min(
										BACKOFF_BASE_MS * 2 ** (row.attempts ?? 0),
										BACKOFF_MAX_MS
									)
							),
						},
					},
				},
			}))
		);
		return 0;
	}
	await UsageMinimum.updateMany(
		{ _id: { $in: rows.map((row) => row._id) } },
		{
			$set: {
				lastError: null,
				nextAttemptAt: null,
				reportedAt: now,
				status: "sent",
			},
		}
	).exec();
	return events.length;
}

/** Months this process already settled (settling is idempotent anyway). */
const settledMonths = new Set<string>();

/**
 * Settle the previous month (once per process) and the accounts that are
 * about to leave, then report what is pending.
 */
export async function settleAndReportMinimums(
	polar: PolarClient,
	now = new Date()
): Promise<number> {
	const month = previousMonth(now);
	if (!settledMonths.has(month)) {
		const { end } = monthRange(month);
		if (end.getTime() + SETTLE_AFTER_MONTH_END_MS <= now.getTime()) {
			await settleUsageMinimums(now, month);
			settledMonths.add(month);
		}
	}
	await settleEndingAccounts(now);
	return await reportUsageMinimums(polar, now);
}
