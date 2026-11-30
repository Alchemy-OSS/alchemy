import { parseStoredTrigger } from "@alchemy/shared/schedule-triggers";
import { MIN_SCHEDULE_INTERVAL_MS } from "@alchemy/shared/schedules";
import { Cron } from "croner";

const CHECKED_RUNS = 5;

function cronFor(cron: string, timezone: string): Cron {
	return new Cron(cron.trim(), { paused: true, timezone });
}

/** Next fire time strictly after `after` (null when the pattern never fires again). */
export function nextRun(
	cron: string,
	timezone: string,
	after: Date
): Date | null {
	return cronFor(cron, timezone).nextRun(after);
}

/**
 * The moment a "once" trigger fires: `at` ("YYYY-MM-DDTHH:mm") read in
 * `timezone` (croner takes an ISO 8601 local time as a run-once pattern).
 * Null when that moment is not after `after`.
 */
export function onceRunAt(
	at: string,
	timezone: string,
	after: Date
): Date | null {
	return new Cron(`${at}:00`, { paused: true, timezone }).nextRun(after);
}

/**
 * Next clock run of a schedule (batch 2 triggers): the cron expression,
 * the date of a "once" trigger, or null for event and "after" schedules
 * (they never run from the clock).
 */
export function triggerNextRun(
	schedule: { cron: string; timezone: string; trigger?: unknown },
	after: Date
): Date | null {
	const trigger = parseStoredTrigger(schedule.trigger);
	if (!trigger) {
		return nextRun(schedule.cron, schedule.timezone, after);
	}
	if (trigger.kind === "once") {
		return onceRunAt(trigger.at, schedule.timezone, after);
	}
	return null;
}

/**
 * Semantic validation (the shared schema only checks the syntax): an error
 * message when croner rejects the pattern, it never fires, or two of the
 * next runs are closer than MIN_SCHEDULE_INTERVAL_MS.
 */
export function validateCron(
	cron: string,
	timezone: string,
	now = new Date()
): string | null {
	let runs: Date[];
	try {
		runs = cronFor(cron, timezone).nextRuns(CHECKED_RUNS + 1, now);
	} catch (error) {
		return `Invalid cron expression: ${error instanceof Error ? error.message : String(error)}`;
	}
	if (runs.length === 0) {
		return "This cron expression never fires";
	}
	for (let i = 1; i < runs.length; i += 1) {
		const previous = runs[i - 1] as Date;
		const current = runs[i] as Date;
		if (current.getTime() - previous.getTime() < MIN_SCHEDULE_INTERVAL_MS) {
			return `Schedules may run at most every ${Math.round(MIN_SCHEDULE_INTERVAL_MS / 60_000)} minutes`;
		}
	}
	return null;
}
