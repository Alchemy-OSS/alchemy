import { hostname } from "node:os";

import type { PolarClient } from "@alchemy/auth/lib/payments";
import { GameServer } from "@alchemy/db/models/game-server.model";
import type { VmRoundUp } from "@alchemy/db/models/game-server-billing";
import {
	acquirePlatformLock,
	releasePlatformLock,
} from "@alchemy/db/models/platform-lock.model";
import { UsageMonth } from "@alchemy/db/models/usage-month.model";
import {
	UsageRecord,
	type UsageRecordFields,
} from "@alchemy/db/models/usage-record.model";
import type { ServerStatus } from "@alchemy/shared/api";
import {
	billedRunningMinutes,
	type UsageMeterState,
} from "@alchemy/shared/plans";
import { nextMonthStart } from "@alchemy/shared/usage-cap";
import type { Types } from "mongoose";

import { createLogger, errorMessage } from "../lib/logger";
import {
<<<<<<< HEAD
	billedAddonIds,
	billedAddonUnits,
	type JournaledMeter,
	journalAddonFields,
	journaledAddonOn,
	journaledAddonUnits,
	METERED_ADDONS,
	type MeteredAddon,
} from "./metered-addons";
import { reportBatch, usageBackoffMs, writtenOff } from "./polar-report";
=======
	capAdvances,
	cappedIncrements,
	journaledAdvance,
	ledgerOp,
	roundUpAdvance,
	roundUpCapped,
	sliceCaps,
} from "./usage-cap";
>>>>>>> origin/eng/money-billing
import { settleAndReportMinimums } from "./usage-minimum";
import {
	ERROR_STATE_SELECT,
	errorUsageState,
	RESOURCE_BILLED_STATUSES,
} from "./usage-state";

const log = createLogger("billing.usage");

export const USAGE_TICK_MS = 5 * 60_000;
export const USAGE_EVENT_NAME = "gameserver.runtime";
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/**
 * Longest gap billed in one advance (7 days). A longer gap (an outage of
 * the API) is billed in further advances, one per tick, until the meter
 * caught up (money review #4: no minutes dropped).
 */
export const MAX_METERED_MINUTES = 7 * 24 * 60;
/** `platform_locks` lease guarding Polar reporting (v3 H11). */
export const USAGE_LOCK = "usage";
const USAGE_LOCK_LEASE_MS = 10 * 60_000;
/** Parallel compare-and-set claims per batch. */
const CLAIM_CONCURRENCY = 50;
/** At most this many Polar events per ingest call. */
const EVENTS_PER_BATCH = 480;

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
<<<<<<< HEAD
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
=======
		await meterServers(now, lastTick);
>>>>>>> origin/eng/money-billing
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
			// Money review #4: no age limit; old buckets keep the capped backoff
			// and operators are alerted (`alertStaleUsage`).
			$or: [{ nextAttemptAt: null }, { nextAttemptAt: { $lte: now } }],
			status: "pending",
		})
			.sort({ periodStart: 1 })
			.lean<UsageRecordLean[]>()
			.exec();
		let sent = 0;
		for (let i = 0; i < records.length; i += RECORDS_PER_BATCH) {
			const batch = records.slice(i, i + RECORDS_PER_BATCH);
			await freezeInflight(batch);
			const result = await reportBatch(batch, {
				failed: (failing, error, rejectedAlone) => {
					log.error("polar usage ingest failed", {
						error: errorMessage(error),
						records: failing.length,
					});
					return markFailed(failing, error, now, rejectedAlone);
				},
				send: async (sending) => {
					const events = sending.flatMap((record) => usageEvents(record, now));
					if (events.length > 0) {
						await this.polar.events.ingest({ events });
					}
					await markSent(sending, now);
					return events.length;
				},
			});
			sent += result.sent;
			if (result.unreachable) {
				// Polar unreachable: stop for this tick, retry after the backoff.
				break;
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
 * Whole minutes between `from` and `now`, at most MAX_METERED_MINUTES: a
 * longer gap is billed from `from` on and the rest in the next advances
 * (money review #4, before it skipped ahead and dropped the gap). Null
 * when less than a minute passed.
 */
export function meterAdvance(from: Date, now: Date): MeterAdvance | null {
	const elapsed = Math.min(
		Math.floor((now.getTime() - from.getTime()) / MINUTE_MS),
		MAX_METERED_MINUTES
	);
	if (elapsed < 1) {
		return null;
	}
	return {
		from,
		minutes: elapsed,
		to: new Date(from.getTime() + elapsed * MINUTE_MS),
	};
}

/** Statuses the meter looks at (money review #4: `error` by its resources). */
const METERED_STATUSES: readonly ServerStatus[] = [
	...RUNNING_STATUSES,
	...HIBERNATED_STATUSES,
	...RESOURCE_BILLED_STATUSES,
];

/** The billed state of a metered server right now; null = not billed. */
function meteredState(
	server: Parameters<typeof errorUsageState>[0] & {
		status: ServerStatus;
		wakeCapacity?: unknown;
	}
): UsageState | null {
	// v5 B3: a wake waiting for capacity has no VM: Volume only.
	if (server.wakeCapacity) {
		return "hibernated";
	}
	return server.status === "error"
		? errorUsageState(server)
		: usageStateFor(server.status);
}

/**
 * One metering pass over usage-billed servers (all, or those matching
 * `only`): replay unfinished advances, claim and journal each server's
 * advance with its capped minutes (money review #3), add them to the hourly
 * buckets and apply VM round-ups. Returns the number of advances billed.
 */
async function meterServers(
	now: Date,
	lastTick: number,
	only: Record<string, unknown> = {}
): Promise<number> {
	// Advances an earlier tick claimed but did not finish adding.
	await replayPendingMeters();
	// Servers that left a billed state start fresh when they come back.
	await GameServer.updateMany(
		{
			...only,
			"billing.meteredThrough": { $ne: null },
			"billing.mode": "usage",
			"billing.pendingMeter": null,
			status: { $nin: [...METERED_STATUSES] },
		},
		{ $set: { "billing.meteredThrough": null } }
	).exec();
	const servers = await GameServer.find({
		...only,
		"billing.mode": "usage",
		status: { $in: [...METERED_STATUSES] },
	})
		.select({
			_id: 1,
			"billing.meteredThrough": 1,
			planId: 1,
			status: 1,
			userId: 1,
			wakeCapacity: 1,
			...ERROR_STATE_SELECT,
			// What each add-on's billing rule reads (v5 B2: staticIp, trial).
			...Object.assign(
				{},
				...METERED_ADDONS.map((addon) => addon.handler.meter.select)
			),
		})
		.lean()
		.exec();
	const claims: MeterClaim[] = [];
	const unbilled: Types.ObjectId[] = [];
	for (const server of servers) {
		const state = meteredState(server);
		const stored = server.billing?.meteredThrough ?? null;
		if (!state) {
			// An `error` server with nothing at Hetzner: not billed, starts fresh.
			if (stored) {
				unbilled.push(server._id);
			}
			continue;
		}
		// First sight: the server became billed after the previous tick (at
		// least one minute, as before v3).
		const from = stored
			? new Date(stored)
			: new Date(Math.min(lastTick, now.getTime() - MINUTE_MS));
		// Money review #3: an advance never crosses a UTC month (own cap each).
		const until = Math.min(now.getTime(), nextMonthStart(from).getTime());
		const advance = meterAdvance(from, new Date(until));
		if (!advance) {
			continue;
		}
		claims.push({
			advance,
			pending: {
				from: advance.from,
				id: `${server._id.toString()}:${advance.to.getTime()}`,
				minutes: advance.minutes,
				planId: server.planId ?? null,
				state,
				// Add-ons are billed in every state while on, each by its own
				// rule (v5 B2; money review #5: pre-v5 servers after the notice).
				...journalAddonFields(billedAddonIds(server)),
				userId: server.userId,
			},
			serverId: server._id,
			stored,
		});
	}
	if (unbilled.length > 0) {
		await GameServer.updateMany(
			{ _id: { $in: unbilled }, "billing.pendingMeter": null },
			{ $set: { "billing.meteredThrough": null } }
		).exec();
	}
	await capAdvances(claims);
	const won = await claimAdvances(claims);
	await applyMeters(
		won.map((claim) => ({ pending: claim.pending, serverId: claim.serverId }))
	);
	// v5 H3: round ended VM lifetimes up to whole billed hours.
	await applyVmRoundUps();
	return won.length;
}

/** Passes {@link meterServerUntilNow} makes at most (a 7-day gap per pass). */
const FINAL_METER_PASSES = 60;

/**
 * Money review #4: bill a usage server up to now before it is deleted,
 * so the minutes since the last tick are not lost when it leaves the
 * billed statuses. Its buckets stay and the outbox reports them after the
 * delete. Catches up a long gap in several passes. No-op for servers not
 * billed by usage.
 */
export async function meterServerUntilNow(
	serverId: Types.ObjectId,
	now = new Date()
): Promise<void> {
	for (let pass = 0; pass < FINAL_METER_PASSES; pass += 1) {
		const billed = await meterServers(now, now.getTime() - MINUTE_MS, {
			_id: serverId,
		});
		if (billed === 0) {
			return;
		}
	}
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
	const slices = hourSlices(new Date(pending.from), pending.minutes);
	// Money review #3: minutes over the monthly cap stay out of the billed
	// totals and are kept as `cappedMinutes.<state>` for audit.
	const caps = sliceCaps(slices, pending.capped);
	return slices.map((slice, index) => {
		const cut = caps[index] ?? {};
		const billed = (state: string) => slice.minutes - (cut[state] ?? 0);
		return {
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
						minutesHibernated:
							pending.state === "hibernated" ? billed("hibernated") : 0,
						minutesRunning: pending.state === "running" ? billed("running") : 0,
						// Add-ons in parallel (v5 B2: minutesStaticIp).
						...addonFields("minutesField", (addon) =>
							journaledAddonOn(pending, addon) ? billed(addon.state) : 0
						),
						...cappedIncrements(cut),
					},
					$push: {
						appliedMeters: {
							$each: [pending.id],
							$slice: -APPLIED_METERS_KEPT,
						},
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
<<<<<<< HEAD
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
=======
		};
	});
>>>>>>> origin/eng/money-billing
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
				// Money review #3: the round-up counts toward the monthly cap.
				const capped = await roundUpCapped(server._id, roundUp, minutes);
				if (capped === null) {
					continue;
				}
				try {
					await UsageRecord.updateOne(
						{
							appliedMeters: { $ne: roundUp.id },
							periodStart: hourBucket(new Date(roundUp.endedAt)),
							planId: roundUp.planId,
							serverId: server._id,
						},
						{
							$inc: {
								minutesRunning: minutes - capped,
								...cappedIncrements({ running: capped }),
							},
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
				await ignoringApplied(
					UsageMonth.bulkWrite([
						ledgerOp(server._id, roundUpAdvance(roundUp, minutes), {
							running: capped,
						}),
					])
				);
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

/** Await an idempotent bulk write, ignoring writes already applied. */
async function ignoringApplied(write: Promise<unknown>): Promise<void> {
	try {
		await write;
	} catch (error) {
		if (!onlyAlreadyApplied(error)) {
			throw error;
		}
	}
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
	await ignoringApplied(
		UsageRecord.bulkWrite(applies.flatMap(bucketOps), { ordered: false })
	);
	// Money review #3: what the month billed so far, for the cap.
	await ignoringApplied(
		UsageMonth.bulkWrite(
			applies.map(({ pending, serverId }) =>
				ledgerOp(serverId, journaledAdvance(pending), pending.capped)
			),
			{ ordered: false }
		)
	);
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
	now: Date,
	rejectedAlone: boolean
): Promise<void> {
	const message = errorMessage(error).slice(0, 500);
	await UsageRecord.bulkWrite(
		records.map((record) => {
			const attempts = (record.attempts ?? 0) + 1;
			if (writtenOff(record.attempts ?? 0, rejectedAlone)) {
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
