import { createLogger, errorMessage } from "../lib/logger";
import type { EngineTriggerKind } from "../services/schedule-triggers";
import { triggerNextRun } from "./cron";

const log = createLogger("scheduler");

/** Trigger kinds the trigger engine starts; the tick never claims them. */
export const ENGINE_KINDS: readonly EngineTriggerKind[] = ["event", "after"];

/**
 * Filter matching schedules without a run: the lock is free (or expired)
 * and no run is parked for the next instance (see parked-runs.ts).
 */
export function unlocked(now: Date) {
	return {
		$or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }],
		parked: null,
	};
}

/**
 * The slot after the one being claimed or skipped. Null switches the
 * schedule off: a "once" schedule has no next run, and a stored cron that
 * cannot be read never gets one.
 */
export function nextSlot(
	schedule: {
		_id: { toString: () => string };
		cron: string;
		timezone: string;
		trigger?: unknown;
	},
	now: Date
): Date | null {
	try {
		return triggerNextRun(schedule, now);
	} catch (error) {
		log.warn("invalid stored cron; disabling schedule", {
			error: errorMessage(error),
			scheduleId: schedule._id.toString(),
		});
		return null;
	}
}
