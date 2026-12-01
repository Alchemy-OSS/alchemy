import { hostname } from "node:os";

import type { PolarClient } from "@alchemy/auth/lib/payments";
import {
	GameServer,
	type PendingUsageMeter,
	type VmRoundUp,
} from "@alchemy/db/models/game-server.model";
import {
	acquirePlatformLock,
	releasePlatformLock,
} from "@alchemy/db/models/platform-lock.model";
import {
	UsageRecord,
	type UsageRecordFields,
} from "@alchemy/db/models/usage-record.model";
import type { ServerStatus } from "@alchemy/shared/api";
import {
	billedRunningMinutes,
	type UsageMeterState,
} from "@alchemy/shared/plans";
import type { Types } from "mongoose";

import { ADDON_METERS, type AddonMeter } from "../addons/meters";
import type { AddonServerRecord } from "../addons/types";
import { createLogger, errorMessage } from "../lib/logger";
import { settleAndReportMinimums } from "./usage-minimum";

const log = createLogger("billing.usage");

export const USAGE_TICK_MS = 5 * 60_000;
export const USAGE_EVENT_NAME = "gameserver.runtime";
/** Unreported buckets older than this are no longer retried. */
const REPORT_WINDOW_MS = 7 * 24 * 60 * 60_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** Longest gap billed at once (an outage longer than this is capped). */
export const MAX_METERED_MINUTES = REPORT_WINDOW_MS / MINUTE_MS;
/** `platform_locks` lease guarding Polar reporting (v3 H11). */
export const USAGE_LOCK = "usage";
const USAGE_LOCK_LEASE_MS = 10 * 60_000;
/** Parallel compare-and-set claims per batch. */
const CLAIM_CONCURRENCY = 50;
/** At most this many Polar events per ingest call. */
const EVENTS_PER_BATCH = 480;

/**
 * Add-ons metered in parallel with `running` / `hibernated` (`ADDON_METERS`:
 * v5 B2 Static IP, state `static_ip`, record fields `minutesStaticIp` /
 * `reportedMinutesStaticIp` / `inflightMinutesStaticIp`; then extra storage
 * and every add-on paid with the plan, per unit).
 */
export interface MeteredAddon {
	id: string;
	/** `inflightMinutes<key>`: frozen total of the segment being ingested. */
	inflightField: string;
	/** Its billing rule (who is billed, units, projection). */
	meter: AddonMeter;
	/** `minutes<key>`: minutes metered in the bucket. */
	minutesField: string;
	/** `reportedMinutes<key>`: minutes Polar acknowledged. */
	reportedField: string;
	/** `metadata.state` of its `gameserver.runtime` events. */
	state: UsageMeterState;
}

export const METERED_ADDONS: readonly MeteredAddon[] = ADDON_METERS.map(
	(meter) => ({
		id: meter.id,
		inflightField: `inflightMinutes${meter.recordKey}`,
		meter,
		minutesField: `minutes${meter.recordKey}`,
		reportedField: `reportedMinutes${meter.recordKey}`,
		state: meter.state,
	})
);

/** Running + hibernated + one per add-on, so at most 480 events per call. */
const RECORDS_PER_BATCH = Math.floor(
	EVENTS_PER_BATCH / (2 + METERED_ADDONS.length)
);

/** `{ <field of each add-on>: value(addon) }`, for bucket updates. */
function addonFields(
	field: "inflightField" | "minutesField" | "reportedField",
	value: (addon: MeteredAddon) => unknown
): Record<string, unknown> {
	return Object.fromEntries(
		METERED_ADDONS.map((addon) => [addon[field], value(addon)])
	);
}

/** A stored per-add-on number of a usage record (absent on older records). */
function recordNumber(record: object, field: string): number | null {
	const value = (record as Record<string, unknown>)[field];
	return typeof value === "number" ? value : null;
}

/** Add-on ids billed for a server's minute (each handler's own rule). */
export function billedAddonIds(server: AddonServerRecord): string[] {
	return METERED_ADDONS.filter((addon) => addon.meter.billed(server)).map(
		(addon) => addon.id
	);
}

/**
 * A journaled advance. `addonUnits` is new (add-ons sold by quantity,
 * extra storage: GB per minute); `billing.pendingMeter` is a Mixed field,
 * so it is stored as it is. Absent on older journals: 1 unit.
 */
export type JournaledMeter = PendingUsageMeter & {
	addonUnits?: Record<string, number>;
};

/** Units per minute of the billed add-ons sold by quantity (extra storage: GB). */
export function billedAddonUnits(
	server: AddonServerRecord,
	billed: readonly string[]
): Record<string, number> {
	const units: Record<string, number> = {};
	for (const addon of METERED_ADDONS) {
		const unitsOf = addon.meter.units;
		if (unitsOf && billed.includes(addon.id)) {
			units[addon.id] = unitsOf(server);
		}
	}
	return units;
}

/** Units per minute a journaled advance bills for an add-on (1 when not sold by quantity). */
export function journaledAddonUnits(
	pending: Pick<JournaledMeter, "addonUnits">,
	addon: Pick<MeteredAddon, "id">
): number {
	const units = pending.addonUnits?.[addon.id];
	return typeof units === "number" && Number.isFinite(units) && units >= 0
		? units
		: 1;
}

/**
 * Journal fields of the billed add-ons: `addons`, plus the flag older
 * builds read (`staticIp`), so a rollback replays the same minutes, plus
 * `addonUnits` when an add-on is sold by quantity.
 */
export function journalAddonFields(
	billed: readonly string[],
	units: Record<string, number> = {}
): Pick<JournaledMeter, "addonUnits" | "addons" | "staticIp"> {
	const fields: Pick<JournaledMeter, "addonUnits" | "addons" | "staticIp"> = {
		addons: [...billed],
		...(Object.keys(units).length > 0 ? { addonUnits: { ...units } } : {}),
	};
	for (const addon of METERED_ADDONS) {
		const key = addon.meter.legacyJournalKey;
		if (key) {
			fields[key] = billed.includes(addon.id);
		}
	}
	return fields;
}

/** Whether a journaled advance bills an add-on (`addons`, else the legacy flag). */
export function journaledAddonOn(
	pending: Pick<PendingUsageMeter, "addons" | "staticIp">,
	addon: MeteredAddon
): boolean {
	if (Array.isArray(pending.addons)) {
		return pending.addons.includes(addon.id);
	}
	const key = addon.meter.legacyJournalKey;
	return key ? Boolean(pending[key]) : false;
}
/** Outbox retry backoff: 5 min · 2^attempts, capped at 6 h. */
const BACKOFF_BASE_MS = 5 * 60_000;
const BACKOFF_MAX_MS = 6 * 60 * 60_000;
/** A record rejected alone (4xx) this many times is dead-lettered. */
export const MAX_REJECTED_ATTEMPTS = 10;

/** Delay before the next ingest attempt after `attempts` failures. */
export function usageBackoffMs(attempts: number): number {
	return Math.min(BACKOFF_BASE_MS * 2 ** Math.max(0, attempts), BACKOFF_MAX_MS);
}

/** Polar answered 4xx (validation): retrying the same payload will not help. */
export function isClientRejection(error: unknown): boolean {
	const status = (error as { statusCode?: unknown } | null)?.statusCode;
	return typeof status === "number" && status >= 400 && status < 500;
}

/** Statuses in which a VM exists (billed at the running rate). */
const RUNNING_STATUSES: ReadonlySet<ServerStatus> = new Set([
	"provisioning",
	"installing",
	"active",
	"waking",
	"unreachable",
	"hibernating",
]);
/** Statuses in which only the Volume/IP exist. */
const HIBERNATED_STATUSES: ReadonlySet<ServerStatus> = new Set([
	"hibernated",
	"suspended",
]);

export type UsageState = "running" | "hibernated";

export function usageStateFor(status: ServerStatus): UsageState | null {
	if (RUNNING_STATUSES.has(status)) {
		return "running";
	}
	if (HIBERNATED_STATUSES.has(status)) {
		return "hibernated";
	}
	return null;
}

/** Start of the UTC hour containing `date`. */
export function hourBucket(date: Date): Date {
	const d = new Date(date);
	d.setUTCMinutes(0, 0, 0);
	return d;
}

/**
 * BILLING_MODE=usage: every 5 minutes, ingest one Polar event per billed
 * server (`gameserver.runtime`, metadata { serverId, planId, minutes, state })
 * and accumulate minutes in hourly `UsageRecord` buckets.
 */
export class UsageMeter {
	private timer: ReturnType<typeof setInterval> | null = null;
	private lastTick: number;
	private readonly polar: PolarClient;
	private running = false;
	private migrated = false;
	readonly instanceId: string;
	/** Reporters run under the usage lease after the server buckets. */
	private readonly reporters: ((now: Date) => Promise<number>)[] = [];

	/**
	 * `since`: when minutes of servers seen for the first time start
	 * accruing (tests pin it; `start()` resets it). Servers already metered
	 * continue from their persisted `billing.meteredThrough`.
	 */
	constructor(
		polar: PolarClient,
		since: number = Date.now(),
		instanceId = `${hostname()}:${process.pid}:${Math.random().toString(36).slice(2, 8)}`
	) {
		this.polar = polar;
		this.lastTick = since;
		this.instanceId = instanceId;
	}

	/**
	 * Settle the restart gap at boot, before any status can change: servers
	 * already metered are billed up to now at the state they held during
	 * the outage (persisted), instead of at whatever state the first
	 * interval tick happens to see. Meters only; reporting to Polar happens
	 * on the first tick `start()` runs, so a slow Polar never delays boot.
	 */
	async settle(now = new Date()): Promise<void> {
		if (this.running) {
			return;
		}
		this.running = true;
		try {
			await this.migrateLegacyRecords();
			this.lastTick = now.getTime();
			await this.meter(now, this.lastTick);
		} finally {
			this.running = false;
		}
	}

	start(): void {
		if (this.timer) {
			return;
		}
		// Servers seen for the first time accrue from here (or from `settle()`).
		this.lastTick = Math.max(this.lastTick, Date.now());
		this.timer = setInterval(() => {
			this.tick().catch((error) =>
				log.error("usage tick failed", { error: errorMessage(error) })
			);
		}, USAGE_TICK_MS);
	}

	stop(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
	}

	/** Last completed tick (v3 H12 readiness); null before the first. */
	lastTickAt: Date | null = null;

	/** Tick interval (readiness: stale after 3x). */
	get intervalMs(): number {
		return USAGE_TICK_MS;
	}

	/**
	 * Meter every billed server, then report pending buckets. Minutes are
	 * derived from each server's persisted `billing.meteredThrough` (v3 H11),
	 * so a restart gap is billed and two meters never bill a minute twice:
	 * each advance is a compare-and-set on the previous value, and only a
	 * meter whose advance succeeded adds the minutes to the buckets.
	 * Reporting runs under the `platform_locks` "usage" lease.
	 */
	async tick(now = new Date()): Promise<number> {
		if (this.running) {
			return 0;
		}
		this.running = true;
		try {
			await this.migrateLegacyRecords();
			const since = this.lastTick;
			this.lastTick = now.getTime();
			await this.meter(now, since);
			const sent = await this.reportUnderLease(now);
			this.lastTickAt = new Date();
			return sent;
		} finally {
			this.running = false;
		}
	}

	private async migrateLegacyRecords(): Promise<void> {
		if (!this.migrated) {
			await markLegacyRecordsReported();
			this.migrated = true;
		}
	}

	private async meter(now: Date, lastTick: number): Promise<void> {
		// Advances an earlier tick claimed but did not finish adding.
		await replayPendingMeters();
		// Servers that left a billed state start fresh when they come back.
		await GameServer.updateMany(
			{
				"billing.meteredThrough": { $ne: null },
				"billing.mode": "usage",
				"billing.pendingMeter": null,
				status: { $nin: [...RUNNING_STATUSES, ...HIBERNATED_STATUSES] },
			},
			{ $set: { "billing.meteredThrough": null } }
		).exec();
		const servers = await GameServer.find({
			"billing.mode": "usage",
			status: { $in: [...RUNNING_STATUSES, ...HIBERNATED_STATUSES] },
		})
			.select({
				_id: 1,
				"billing.meteredThrough": 1,
				planId: 1,
				status: 1,
				userId: 1,
				wakeCapacity: 1,
				// What each add-on's billing rule reads (v5 B2: staticIp, trial).
				...Object.assign(
					{},
					...METERED_ADDONS.map((addon) => addon.meter.select)
				),
			})
			.lean()
			.exec();
		const claims: MeterClaim[] = [];
		for (const server of servers) {
			// v5 B3: a wake waiting for capacity has no VM: Volume only.
			const state = server.wakeCapacity
				? "hibernated"
				: usageStateFor(server.status);
			const stored = server.billing?.meteredThrough ?? null;
			// First sight: the server became billed after the previous tick (at
			// least one minute, as before v3).
			const from = stored
				? new Date(stored)
				: new Date(Math.min(lastTick, now.getTime() - MINUTE_MS));
			const advance = meterAdvance(from, now);
			if (!(state && advance)) {
				continue;
			}
			const billed = billedAddonIds(server);
			claims.push({
				advance,
				pending: {
					from: advance.from,
					id: `${server._id.toString()}:${advance.to.getTime()}`,
					minutes: advance.minutes,
					planId: server.planId ?? null,
					state,
					// Add-ons are billed in every state while on, each by its own
					// rule (v5 B2: pre-v5 servers keep their Floating IP free).
					...journalAddonFields(billed, billedAddonUnits(server, billed)),
					userId: server.userId,
				},
				serverId: server._id,
				stored,
			});
		}
		const won = await claimAdvances(claims);
		await applyMeters(
			won.map((claim) => ({ pending: claim.pending, serverId: claim.serverId }))
		);
		// v5 H3: round ended VM lifetimes up to whole billed hours.
		await applyVmRoundUps();
	}

	/**
	 * Adds a reporter run under the usage lease on every tick, after the
	 * server buckets (account add-ons, `billing/account-addon-meter.ts`).
	 * A failing reporter is logged and does not stop the others.
	 */
	reportAlso(reporter: (now: Date) => Promise<number>): void {
		this.reporters.push(reporter);
	}

	/** `report()` under the platform-wide usage lease; 0 while another instance holds it. */
	private async reportUnderLease(now: Date): Promise<number> {
		if (
			!(await acquirePlatformLock(
				USAGE_LOCK,
				this.instanceId,
				USAGE_LOCK_LEASE_MS,
				now
			))
		) {
			return 0;
		}
		try {
			const sent = await this.report(now);
			let extra = 0;
			for (const reporter of this.reporters) {
				extra += await reporter(now).catch((error) => {
					log.error("usage reporter failed", { error: errorMessage(error) });
					return 0;
				});
			}
			// v5: monthly minimum of usage-billed accounts.
			const minimums = await settleAndReportMinimums(this.polar, now).catch(
				(error) => {
					log.error("usage minimum settlement failed", {
						error: errorMessage(error),
					});
					return 0;
				}
			);
			return sent + extra + minimums;
		} finally {
			await releasePlatformLock(USAGE_LOCK, this.instanceId).catch(
				() => undefined
			);
		}
	}

	/**
	 * Drain the outbox: ingest every `pending` bucket whose backoff elapsed
	 * (this tick's and earlier ones whose ingest failed). Before ingesting, each
	 * record's cumulative totals are frozen as its in-flight segment; until
	 * Polar acknowledges it, every retry resends exactly that segment (same
	 * event id, same minutes), so a resend after an ambiguous failure (timeout
	 * after Polar stored the batch) is deduplicated. Minutes that accrue
	 * meanwhile are sent as the next segment once this one is acknowledged.
	 * A 4xx on a batch falls back to
	 * per-record ingest to isolate a poison record. Returns the number of
	 * events ingested.
	 */
	private async report(now: Date): Promise<number> {
		const records = await UsageRecord.find({
			$or: [{ nextAttemptAt: null }, { nextAttemptAt: { $lte: now } }],
			periodStart: { $gte: new Date(now.getTime() - REPORT_WINDOW_MS) },
			status: "pending",
		})
			.sort({ periodStart: 1 })
			.lean<UsageRecordLean[]>()
			.exec();
		let sent = 0;
		for (let i = 0; i < records.length; i += RECORDS_PER_BATCH) {
			const batch = records.slice(i, i + RECORDS_PER_BATCH);
			await freezeInflight(batch);
			const events = batch.flatMap((record) => usageEvents(record, now));
			if (events.length === 0) {
				await markSent(batch, now);
				continue;
			}
			try {
				await this.polar.events.ingest({ events });
				await markSent(batch, now);
				sent += events.length;
				continue;
			} catch (error) {
				if (!isClientRejection(error) || batch.length === 1) {
					log.error("polar usage ingest failed", {
						error: errorMessage(error),
						events: events.length,
					});
					await markFailed(batch, error, now);
					if (!isClientRejection(error)) {
						// Polar unreachable: stop for this tick, retry after the backoff.
						break;
					}
					continue;
				}
			}
			sent += await this.reportIndividually(batch, now);
		}
		return sent;
	}

	/** Per-record ingest after a batch was rejected (isolates the poison record). */
	private async reportIndividually(
		batch: UsageRecordLean[],
		now: Date
	): Promise<number> {
		let sent = 0;
		for (const record of batch) {
			const events = usageEvents(record, now);
			try {
				if (events.length > 0) {
					await this.polar.events.ingest({ events });
				}
				await markSent([record], now);
				sent += events.length;
			} catch (error) {
				await markFailed([record], error, now);
				if (!isClientRejection(error)) {
					break;
				}
			}
		}
		return sent;
	}
}

type UsageRecordLean = UsageRecordFields & { _id: unknown };

export interface MeterAdvance {
	from: Date;
	minutes: number;
	/** New `meteredThrough` (the sub-minute remainder carries over). */
	to: Date;
}

/**
 * Whole minutes between `from` and `now` (capped at MAX_METERED_MINUTES;
 * a longer gap skips ahead to `now`). Null when less than a minute passed.
 */
export function meterAdvance(from: Date, now: Date): MeterAdvance | null {
	const elapsed = Math.floor((now.getTime() - from.getTime()) / MINUTE_MS);
	if (elapsed < 1) {
		return null;
	}
	if (elapsed > MAX_METERED_MINUTES) {
		return {
			from: new Date(now.getTime() - MAX_METERED_MINUTES * MINUTE_MS),
			minutes: MAX_METERED_MINUTES,
			to: now,
		};
	}
	return {
		from,
		minutes: elapsed,
		to: new Date(from.getTime() + elapsed * MINUTE_MS),
	};
}

/** Split `minutes` starting at `from` across UTC hour buckets. */
export function hourSlices(
	from: Date,
	minutes: number
): { minutes: number; periodStart: Date }[] {
	const slices: { minutes: number; periodStart: Date }[] = [];
	let cursor = from.getTime();
	let left = minutes;
	while (left > 0) {
		const periodStart = hourBucket(new Date(cursor));
		const untilNextHour = Math.ceil(
			(periodStart.getTime() + HOUR_MS - cursor) / MINUTE_MS
		);
		const take = Math.min(left, Math.max(1, untilNextHour));
		slices.push({ minutes: take, periodStart });
		cursor += take * MINUTE_MS;
		left -= take;
	}
	return slices;
}

interface MeterClaim {
	advance: MeterAdvance;
	/** Journal entry written with the advance. */
	pending: JournaledMeter;
	serverId: Types.ObjectId;
	/** `meteredThrough` as read (null: never metered). */
	stored: Date | null;
}

interface PendingApply {
	pending: JournaledMeter;
	serverId: Types.ObjectId;
}

/**
 * Phase one of metering: advance each server's `meteredThrough` with a
 * compare-and-set on the value that was read, journaling the advance's
 * minutes as `billing.pendingMeter` in the same write. Only claims whose
 * advance matched are billed, so a concurrent meter that read the same
 * value bills nothing for that server; a server with an unfinished journal
 * entry is not advanced until it is replayed.
 */
async function claimAdvances(claims: MeterClaim[]): Promise<MeterClaim[]> {
	const won: MeterClaim[] = [];
	for (let i = 0; i < claims.length; i += CLAIM_CONCURRENCY) {
		const batch = claims.slice(i, i + CLAIM_CONCURRENCY);
		const results = await Promise.all(
			batch.map((claim) =>
				GameServer.updateOne(
					{
						_id: claim.serverId,
						"billing.meteredThrough": claim.stored,
						"billing.pendingMeter": null,
					},
					{
						$set: {
							"billing.meteredThrough": claim.advance.to,
							"billing.pendingMeter": claim.pending,
						},
					}
				).exec()
			)
		);
		for (const [index, result] of results.entries()) {
			const claim = batch[index];
			if (claim && result.modifiedCount === 1) {
				won.push(claim);
			}
		}
	}
	return won;
}

const DUPLICATE_KEY = 11_000;
/** Applied meter ids kept per bucket (a bucket sees ~12 advances an hour). */
const APPLIED_METERS_KEPT = 50;

/** Bucket increments of one journaled advance, skipped where already applied. */
function bucketOps({ pending, serverId }: PendingApply) {
	return hourSlices(new Date(pending.from), pending.minutes).map((slice) => ({
		updateOne: {
			// Keyed by plan too: after a mid-hour plan change the next tick
			// opens a bucket billed at the new plan.
			filter: {
				appliedMeters: { $ne: pending.id },
				periodStart: slice.periodStart,
				planId: pending.planId,
				serverId,
			},
			update: {
				$inc: {
					minutesHibernated: pending.state === "hibernated" ? slice.minutes : 0,
					minutesRunning: pending.state === "running" ? slice.minutes : 0,
					// Add-ons in parallel (v5 B2: minutesStaticIp); add-ons sold by
					// quantity count unit-minutes (extra storage: GB-minutes).
					...addonFields("minutesField", (addon) =>
						journaledAddonOn(pending, addon)
							? slice.minutes * journaledAddonUnits(pending, addon)
							: 0
					),
				},
				$push: {
					appliedMeters: { $each: [pending.id], $slice: -APPLIED_METERS_KEPT },
				},
				// Outbox: new minutes are pending until ingested.
				$set: { status: "pending" },
				$setOnInsert: {
					planScopedIds: true,
					reportedMinutesHibernated: 0,
					reportedMinutesRunning: 0,
					...addonFields("reportedField", () => 0),
					userId: pending.userId,
				},
			},
			upsert: true,
		},
	}));
}

/**
 * v5 H3: extra running minutes that round one ended VM lifetime up to
 * whole billed hours (`billedRunningMinutes`); the lifetime itself was
 * metered minute by minute.
 */
export function vmRoundUpMinutes(
	roundUp: Pick<VmRoundUp, "createdAt" | "endedAt">
): number {
	const lifetime = Math.floor(
		(new Date(roundUp.endedAt).getTime() -
			new Date(roundUp.createdAt).getTime()) /
			MINUTE_MS
	);
	if (lifetime < 0) {
		return 0;
	}
	return Math.max(0, billedRunningMinutes(Math.max(1, lifetime)) - lifetime);
}

/**
 * Apply queued VM round-ups (pushed by the provisioner when a VM is
 * removed): the extra minutes go into the bucket of the hour the VM
 * ended, idempotently per round-up id, then the entry is pulled.
 */
async function applyVmRoundUps(): Promise<void> {
	const servers = await GameServer.find({
		"billing.vmRoundUps.0": { $exists: true },
	})
		.select({ _id: 1, "billing.vmRoundUps": 1 })
		.lean()
		.exec();
	for (const server of servers) {
		for (const roundUp of server.billing?.vmRoundUps ?? []) {
			const minutes = vmRoundUpMinutes(roundUp);
			if (minutes > 0) {
				try {
					await UsageRecord.updateOne(
						{
							appliedMeters: { $ne: roundUp.id },
							periodStart: hourBucket(new Date(roundUp.endedAt)),
							planId: roundUp.planId,
							serverId: server._id,
						},
						{
							$inc: { minutesRunning: minutes },
							$push: {
								appliedMeters: {
									$each: [roundUp.id],
									$slice: -APPLIED_METERS_KEPT,
								},
							},
							$set: { status: "pending" },
							$setOnInsert: {
								minutesHibernated: 0,
								...addonFields("minutesField", () => 0),
								planScopedIds: true,
								reportedMinutesHibernated: 0,
								reportedMinutesRunning: 0,
								...addonFields("reportedField", () => 0),
								userId: roundUp.userId,
							},
						},
						{ upsert: true }
					).exec();
				} catch (error) {
					if ((error as { code?: number }).code !== DUPLICATE_KEY) {
						throw error;
					}
				}
			}
			await GameServer.updateOne(
				{ _id: server._id },
				{ $pull: { "billing.vmRoundUps": { id: roundUp.id } } }
			).exec();
		}
	}
}

/**
 * Only duplicate-key errors: the bucket exists and its filter missed because
 * the advance was already applied there (its upsert then collides).
 */
function onlyAlreadyApplied(error: unknown): boolean {
	const writeErrors = (error as { writeErrors?: unknown } | null)?.writeErrors;
	const list = Array.isArray(writeErrors) ? writeErrors : [writeErrors];
	return (
		writeErrors !== undefined &&
		list.length > 0 &&
		list.every(
			(entry) => (entry as { code?: unknown } | null)?.code === DUPLICATE_KEY
		)
	);
}

/**
 * Phase two: add the journaled minutes to the buckets (idempotent per
 * advance id), then clear each server's journal entry. A failure leaves
 * the entries for `replayPendingMeters` on the next tick.
 */
async function applyMeters(applies: PendingApply[]): Promise<void> {
	if (applies.length === 0) {
		return;
	}
	const ops = applies.flatMap(bucketOps);
	try {
		await UsageRecord.bulkWrite(ops, { ordered: false });
	} catch (error) {
		if (!onlyAlreadyApplied(error)) {
			throw error;
		}
	}
	await GameServer.bulkWrite(
		applies.map(({ pending, serverId }) => ({
			updateOne: {
				filter: { _id: serverId, "billing.pendingMeter.id": pending.id },
				update: { $set: { "billing.pendingMeter": null } },
			},
		})),
		{ ordered: false }
	);
}

/** Finish advances whose bucket write never completed (crash, Mongo error). */
async function replayPendingMeters(): Promise<void> {
	const servers = await GameServer.find({
		"billing.pendingMeter": { $ne: null },
	})
		.select({ _id: 1, "billing.pendingMeter": 1 })
		.lean()
		.exec();
	const applies = servers.flatMap((server) =>
		server.billing?.pendingMeter
			? [{ pending: server.billing.pendingMeter, serverId: server._id }]
			: []
	);
	if (applies.length > 0) {
		log.warn("replaying unfinished usage meter advances", {
			count: applies.length,
		});
		await applyMeters(applies);
	}
}

/** Totals of the segment being ingested (frozen, or the current ones). */
function sentTotals(record: UsageRecordLean): {
	/** Per add-on id (v5 B2: `static-ip`). */
	addons: Record<string, number>;
	hibernated: number;
	running: number;
} {
	return {
		addons: Object.fromEntries(
			METERED_ADDONS.map((addon) => [
				addon.id,
				recordNumber(record, addon.inflightField) ??
					recordNumber(record, addon.minutesField) ??
					0,
			])
		),
		hibernated: record.inflightMinutesHibernated ?? record.minutesHibernated,
		running: record.inflightMinutesRunning ?? record.minutesRunning,
	};
}

/** Filter value matching a stored add-on total (absent on older records = 0). */
function addonTotalFilter(total: number): number | { $in: (number | null)[] } {
	return total === 0 ? { $in: [0, null] } : total;
}

/** `$max` of the reported counters to a segment's totals. */
function reportedMax(sent: ReturnType<typeof sentTotals>) {
	return {
		reportedMinutesHibernated: sent.hibernated,
		reportedMinutesRunning: sent.running,
		...addonFields("reportedField", (addon) => sent.addons[addon.id] ?? 0),
	};
}

/** Clears every in-flight segment total. */
function clearedInflight() {
	return {
		inflightMinutesHibernated: null,
		inflightMinutesRunning: null,
		...addonFields("inflightField", () => null),
	};
}

/**
 * Freeze the current totals as the in-flight segment of records that have
 * none yet (records with one keep it: a retry must resend the same segment).
 * Mutates the in-memory records to match what is stored.
 */
async function freezeInflight(records: UsageRecordLean[]): Promise<void> {
	const fresh = records.filter(
		(record) =>
			(record.inflightMinutesRunning ?? null) === null ||
			(record.inflightMinutesHibernated ?? null) === null
	);
	if (fresh.length === 0) {
		return;
	}
	await UsageRecord.bulkWrite(
		fresh.map((record) => ({
			updateOne: {
				filter: { _id: record._id, inflightMinutesRunning: null },
				update: {
					$set: {
						inflightMinutesHibernated: record.minutesHibernated,
						inflightMinutesRunning: record.minutesRunning,
						...addonFields(
							"inflightField",
							(addon) => recordNumber(record, addon.minutesField) ?? 0
						),
					},
				},
			},
		}))
	);
	for (const record of fresh) {
		record.inflightMinutesHibernated ??= record.minutesHibernated;
		record.inflightMinutesRunning ??= record.minutesRunning;
		const fields = record as unknown as Record<string, unknown>;
		for (const addon of METERED_ADDONS) {
			fields[addon.inflightField] ??=
				recordNumber(record, addon.minutesField) ?? 0;
		}
	}
}

/**
 * Record what was ingested. The reported counters advance to the in-flight
 * segment's totals (so the next event carries only newer minutes) and the
 * segment is cleared; the record becomes `sent` only when no minutes
 * accrued beyond the segment.
 */
async function markSent(records: UsageRecordLean[], now: Date): Promise<void> {
	if (records.length === 0) {
		return;
	}
	await UsageRecord.bulkWrite(
		records.flatMap((record) => {
			const sent = sentTotals(record);
			return [
				{
					updateOne: {
						filter: { _id: record._id },
						update: {
							$max: reportedMax(sent),
							$set: {
								attempts: 0,
								...clearedInflight(),
								lastError: null,
								nextAttemptAt: null,
								reportedAt: now,
							},
						},
					},
				},
				{
					updateOne: {
						filter: {
							_id: record._id,
							minutesHibernated: sent.hibernated,
							minutesRunning: sent.running,
							...addonFields("minutesField", (addon) =>
								addonTotalFilter(sent.addons[addon.id] ?? 0)
							),
						},
						update: { $set: { status: "sent" } },
					},
				},
			];
		})
	);
}

/** Back off (or dead-letter a record that Polar keeps rejecting on its own). */
async function markFailed(
	records: UsageRecordLean[],
	error: unknown,
	now: Date
): Promise<void> {
	const message = errorMessage(error).slice(0, 500);
	const rejectedAlone = records.length === 1 && isClientRejection(error);
	await UsageRecord.bulkWrite(
		records.map((record) => {
			const attempts = (record.attempts ?? 0) + 1;
			if (rejectedAlone && attempts >= MAX_REJECTED_ATTEMPTS) {
				log.error("usage record dead-lettered after repeated rejections", {
					attempts,
					error: message,
					periodStart: record.periodStart.toISOString(),
					serverId: record.serverId.toString(),
				});
				// Write the poison segment off (reported = its totals) so minutes
				// accruing later are sent as a fresh segment, not this one again.
				const sent = sentTotals(record);
				return {
					updateOne: {
						filter: { _id: record._id },
						update: {
							$max: reportedMax(sent),
							$set: {
								attempts: 0,
								...clearedInflight(),
								lastError: message,
								nextAttemptAt: null,
								status: "sent",
							},
						},
					},
				};
			}
			return {
				updateOne: {
					filter: { _id: record._id },
					update: {
						$inc: { attempts: 1 },
						$set: {
							lastError: message,
							nextAttemptAt: new Date(
								now.getTime() + usageBackoffMs(record.attempts ?? 0)
							),
						},
					},
				},
			};
		})
	);
}

/**
 * Events of a record's in-flight segment. The id is deterministic per
 * (server, bucket, plan, state, segment total), so resends dedupe in Polar;
 * the plan segment keeps two plan buckets of one hour from colliding.
 * Exported for the test that pins the event shape existing Polar meters
 * and unreported records depend on.
 */
export function usageEvents(record: UsageRecordLean, now: Date) {
	const serverId = record.serverId.toString();
	const bucket = record.periodStart.toISOString();
	const scope = record.planScopedIds
		? `${serverId}:${bucket}:${record.planId ?? ""}`
		: `${serverId}:${bucket}`;
	const sent = sentTotals(record);
	const pending: [UsageMeterState, number, number][] = [
		[
			"running",
			sent.running,
			sent.running - (record.reportedMinutesRunning ?? 0),
		],
		[
			"hibernated",
			sent.hibernated,
			sent.hibernated - (record.reportedMinutesHibernated ?? 0),
		],
		// Add-ons, metered in parallel (v5 B2: `static_ip`).
		...METERED_ADDONS.map((addon): [UsageMeterState, number, number] => {
			const total = sent.addons[addon.id] ?? 0;
			return [
				addon.state,
				total,
				total - (recordNumber(record, addon.reportedField) ?? 0),
			];
		}),
	];
	return pending
		.filter(([, , minutes]) => minutes > 0)
		.map(([state, total, minutes]) => ({
			externalCustomerId: record.userId,
			externalId: `${scope}:${state}:${total}`,
			metadata: {
				minutes,
				planId: record.planId ?? "",
				serverId,
				state,
			},
			name: USAGE_EVENT_NAME,
			timestamp: now,
		}));
}

/**
 * Records written before per-bucket reporting existed have no reported
 * counters; treat them as reported so they are never billed twice.
 */
async function markLegacyRecordsReported(): Promise<void> {
	await UsageRecord.updateMany(
		{ reportedMinutesRunning: { $exists: false } },
		[
			{
				$set: {
					reportedMinutesHibernated: "$minutesHibernated",
					reportedMinutesRunning: "$minutesRunning",
				},
			},
		],
		{ updatePipeline: true }
	).exec();
	// Outbox fields (F7b): fully reported records are sent, the rest pending.
	await UsageRecord.updateMany(
		{ status: { $exists: false } },
		[
			{
				$set: {
					attempts: 0,
					lastError: null,
					nextAttemptAt: null,
					status: {
						$cond: [
							{
								$and: [
									{ $gte: ["$reportedMinutesRunning", "$minutesRunning"] },
									{
										$gte: ["$reportedMinutesHibernated", "$minutesHibernated"],
									},
								],
							},
							"sent",
							"pending",
						],
					},
				},
			},
		],
		{ updatePipeline: true }
	).exec();
}
