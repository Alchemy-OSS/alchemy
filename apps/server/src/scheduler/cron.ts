import { parseStoredTrigger } from "@alchemy/shared/schedule-triggers";
import { MIN_SCHEDULE_INTERVAL_MS } from "@alchemy/shared/schedules";
import { Cron } from "croner";

const CHECKED_RUNS = 5;
const WHITESPACE = /\s+/;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** Looked ahead for a repeated hour: longer than any clock change. */
const CLOCK_CHANGE_MINUTES = 180;

function cronFor(cron: string, timezone: string): Cron {
	return new Cron(cron.trim(), { paused: true, timezone });
}

/** Whether the pattern runs in every hour ("*\/30 * * * *"). */
function runsEveryHour(cron: string): boolean {
	return cron.trim().split(WHITESPACE)[1] === "*";
}

/**
 * Next fire time strictly after `after` (null when the pattern never fires again).
 *
 * When clocks go back one hour happens twice. Croner leaves out the second
 * pass and, asked during it, answers with a time of the first pass, which is
 * over. Here a pattern for every hour runs in both passes, and one with set
 * hours runs in the first pass only, so once that night.
 */
export function nextRun(
	cron: string,
	timezone: string,
	after: Date
): Date | null {
	const job = cronFor(cron, timezone);
	const next = job.nextRun(after);
	if (!next) {
		return null;
	}
	const everyHour = runsEveryHour(cron);
	const gap = next.getTime() - after.getTime();
	if (gap > 0 && !(everyHour && gap > HOUR_MS)) {
		return next;
	}
	const minute = Math.floor(after.getTime() / MINUTE_MS) * MINUTE_MS;
	for (let i = 1; i <= CLOCK_CHANGE_MINUTES; i += 1) {
		const at = new Date(minute + i * MINUTE_MS);
		if (everyHour) {
			if (job.match(at)) {
				return at;
			}
			continue;
		}
		// Ask again from later on, until the answer is not in the past.
		const later = job.nextRun(new Date(at.getTime() - 1000));
		if (!later || later > after) {
			return later;
		}
	}
	return gap > 0 ? next : null;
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
