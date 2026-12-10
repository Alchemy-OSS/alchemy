import { GameServer } from "@alchemy/db/models/game-server.model";
import type { VmRoundUp } from "@alchemy/db/models/game-server-billing";
import { UsageMonth } from "@alchemy/db/models/usage-month.model";
import { UsageRecord } from "@alchemy/db/models/usage-record.model";
import { billedRunningMinutes } from "@alchemy/shared/plans";
import type { Types } from "mongoose";

import { createLogger } from "../lib/logger";
import {
	addonFields,
	type JournaledMeter,
	journaledAddonOn,
	journaledAddonUnits,
} from "./metered-addons";
import {
	cappedIncrements,
	cappedUnitMinutes,
	journaledAdvance,
	ledgerOp,
	roundUpAdvance,
	roundUpCapped,
	sliceCaps,
} from "./usage-cap";

/**
 * Phase two of usage metering (`./usage`): add claimed advances to the
 * hourly `UsageRecord` buckets and the monthly cap ledgers
 * (`UsageMonth`), idempotently per advance id, and apply VM round-ups.
 */

const log = createLogger("billing.usage");

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DUPLICATE_KEY = 11_000;
/** Applied meter ids kept per bucket (a bucket sees ~12 advances an hour). */
const APPLIED_METERS_KEPT = 50;

export interface PendingApply {
	pending: JournaledMeter;
	serverId: Types.ObjectId;
}

/** Start of the UTC hour containing `date`. */
export function hourBucket(date: Date): Date {
	const d = new Date(date);
	d.setUTCMinutes(0, 0, 0);
	return d;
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
						// Add-ons in parallel (v5 B2: minutesStaticIp); add-ons sold by
						// quantity count unit-minutes (extra storage: GB-minutes).
						...addonFields("minutesField", (addon) =>
							journaledAddonOn(pending, addon)
								? billed(addon.state) * journaledAddonUnits(pending, addon)
								: 0
						),
						...cappedIncrements(cappedUnitMinutes(cut, pending)),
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
		};
	});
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

/** Add one round-up's billed and capped minutes to its bucket (once per id). */
async function applyRoundUp(
	serverId: Types.ObjectId,
	roundUp: VmRoundUp,
	minutes: number,
	capped: number
): Promise<void> {
	try {
		await UsageRecord.updateOne(
			{
				appliedMeters: { $ne: roundUp.id },
				periodStart: hourBucket(new Date(roundUp.endedAt)),
				planId: roundUp.planId,
				serverId,
			},
			{
				$inc: {
					minutesRunning: minutes - capped,
					...cappedIncrements({ running: capped }),
				},
				$push: {
					appliedMeters: { $each: [roundUp.id], $slice: -APPLIED_METERS_KEPT },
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
			ledgerOp(serverId, roundUpAdvance(roundUp, minutes), {
				running: capped,
			}),
		])
	);
}

/**
 * Apply queued VM round-ups (pushed by the provisioner when a VM is
 * removed): the extra minutes go into the bucket of the hour the VM
 * ended, idempotently per round-up id, then the entry is pulled. Money
 * review #3: the round-up counts toward the monthly cap.
 */
export async function applyVmRoundUps(): Promise<void> {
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
				const capped = await roundUpCapped(server._id, roundUp, minutes);
				if (capped === null) {
					// Another meter journaled the split meanwhile: next tick.
					continue;
				}
				await applyRoundUp(server._id, roundUp, minutes, capped);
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
 * Phase two: add the journaled minutes to the buckets and the monthly
 * ledgers (idempotent per advance id), then clear each server's journal
 * entry. A failure leaves the entries for `replayPendingMeters` on the
 * next tick.
 */
export async function applyMeters(applies: PendingApply[]): Promise<void> {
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
export async function replayPendingMeters(): Promise<void> {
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
