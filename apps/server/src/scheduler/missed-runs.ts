import {
	Schedule,
	type ScheduleLastRun,
} from "@alchemy/db/models/schedule.model";

import { createLogger } from "../lib/logger";
import type { ServerBus } from "../realtime/bus";
import { logActivity } from "../services/activity";
import { publishSchedules } from "../services/schedule-access";
import { ENGINE_KINDS, nextSlot, unlocked } from "./claims";
import { appendLog } from "./steps";

const log = createLogger("scheduler");

/**
 * How late a clock run may still start. Long enough for a release or a
 * restart of the control plane, which must not lose a run; short enough
 * that a 04:00 restart never lands in the evening after a real outage.
 */
export const MISSED_RUN_GRACE_MS = 15 * 60_000;

/** Skips per tick; the rest wait for the next one (after a long outage). */
const MAX_SKIPS_PER_TICK = 200;

/** Runs due before this moment are too late to start. */
export function missedBefore(now: Date): Date {
	return new Date(now.getTime() - MISSED_RUN_GRACE_MS);
}

/** "2026-10-23 04:00 (Europe/Berlin)", on the schedule's own clock. */
function slotText(dueAt: Date, timezone: string): string {
	try {
		// Swedish dates and times are ISO shaped.
		const local = new Intl.DateTimeFormat("sv-SE", {
			dateStyle: "short",
			timeStyle: "short",
			timeZone: timezone,
		}).format(dueAt);
		return `${local} (${timezone})`;
	} catch {
		return dueAt.toISOString();
	}
}

/** Run log of a missed run. */
export function missedRunLog(
	dueAt: Date,
	timezone: string,
	switchedOff: boolean
): string {
	return `Skipped: this run was due at ${slotText(dueAt, timezone)} and could not start within ${MISSED_RUN_GRACE_MS / 60_000} minutes${switchedOff ? ". This schedule is now switched off" : ""}`;
}

/** Line added to the run that was still going when the next one came due. */
export function overlappedRunLine(
	dueAt: Date,
	timezone: string,
	switchedOff: boolean
): string {
	return `The run due at ${slotText(dueAt, timezone)} was skipped because this run was still going${switchedOff ? ". This schedule is now switched off" : ""}`;
}

/** The last run when the slot came due during it, else null. */
function runDuring(
	lastRun: ScheduleLastRun | null | undefined,
	dueAt: Date
): ScheduleLastRun | null {
	return lastRun?.finishedAt &&
		lastRun.startedAt <= dueAt &&
		dueAt < lastRun.finishedAt
		? lastRun
		: null;
}

/**
 * Record every clock run later than MISSED_RUN_GRACE_MS as skipped and set
 * the next slot, in one `findOneAndUpdate` so two instances never record
 * the same slot twice. A "once" schedule is switched off as if it had run.
 * A slot that came due during the last run only adds a line to that run:
 * its result and log stay.
 * Like every skipped run this starts no "after" schedule. Returns the
 * number of runs skipped.
 */
export async function skipMissedRuns(
	bus: Pick<ServerBus, "publish">,
	now: Date
): Promise<number> {
	const due = {
		enabled: true,
		...unlocked(now),
		"trigger.kind": { $nin: [...ENGINE_KINDS] },
	};
	const missed = await Schedule.find({
		...due,
		nextRunAt: { $lt: missedBefore(now) },
	})
		.sort({ nextRunAt: 1 })
		.limit(MAX_SKIPS_PER_TICK)
		.select({ cron: 1, lastRun: 1, nextRunAt: 1, timezone: 1, trigger: 1 })
		.lean()
		.exec();
	let skipped = 0;
	for (const candidate of missed) {
		const dueAt = candidate.nextRunAt;
		if (!dueAt) {
			continue;
		}
		const next = nextSlot(candidate, now);
		const { timezone } = candidate;
		const during = runDuring(candidate.lastRun, dueAt);
		const doc = await Schedule.findOneAndUpdate(
			{
				...due,
				_id: candidate._id,
				nextRunAt: dueAt,
				...(during ? { "lastRun.finishedAt": during.finishedAt } : {}),
			},
			{
				$set: {
					...(during
						? {
								"lastRun.log": appendLog(
									during.log,
									overlappedRunLine(dueAt, timezone, next === null)
								),
							}
						: {
								lastRun: {
									finishedAt: now,
									log: missedRunLog(dueAt, timezone, next === null),
									startedAt: now,
									status: "skipped",
									trigger: "schedule",
								},
							}),
					lockedBy: null,
					lockedUntil: null,
					nextRunAt: next,
					...(next ? {} : { enabled: false }),
				},
			},
			{ returnDocument: "after" }
		).exec();
		if (!doc) {
			// Another instance recorded it, or somebody just changed the schedule.
			continue;
		}
		skipped += 1;
		const scheduleId = doc._id.toString();
		log.info("missed schedule run skipped", {
			dueAt: dueAt.toISOString(),
			scheduleId,
		});
		await publishSchedules(bus, [doc]);
		await logActivity({
			message: `Schedule "${doc.name}" skipped (${during ? "the run before it was still going" : "missed its time"})`,
			metadata: {
				createdBy: doc.userId,
				dueAt: dueAt.toISOString(),
				reason: during ? "overlap" : "missed",
				scheduleId,
				status: "skipped",
				trigger: "schedule",
			},
			serverId: doc.serverId.toString(),
			type: "schedule.run",
			userId: null,
		});
	}
	return skipped;
}
