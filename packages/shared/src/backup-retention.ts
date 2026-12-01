import { z } from "zod";

import { PLANS } from "./plans";

/**
 * Retention of offsite backup copies (add-on `backup-storage`): the rule a
 * server owner picks from a short list, and the pure plan of which copies
 * it removes. The rule runs after a new offsite copy completes, never on
 * its own, so changing it deletes nothing until the next copy.
 *
 * Two promises hold for every rule: the newest copy is never removed, and
 * a copy marked "keep" is never removed. Days and weeks are counted in UTC
 * (weeks start on Monday), so the plan does not depend on a time zone.
 */

/** The most kept backups any plan includes (`Plan.backupSlots`). */
export const MAX_RETENTION_COUNT = Math.max(
	...Object.values(PLANS).map((plan) => plan.backupSlots)
);

/**
 * The longest any plan keeps an offsite copy (`Plan.backupRetentionDays`):
 * a copy is removed after it anyway, so a rule cannot ask for longer.
 */
export const MAX_RETENTION_DAYS = Math.max(
	...Object.values(PLANS).map((plan) => plan.backupRetentionDays)
);

const DAYS_PER_WEEK = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = DAYS_PER_WEEK * DAY_MS;

/** Keep the newest `count` copies. */
export const KeepLastRuleSchema = z.object({
	count: z.number().int().min(1).max(MAX_RETENTION_COUNT),
	kind: z.literal("keep-last"),
});

/**
 * Keep the newest copy of each day for `dailyDays` days and the newest
 * copy of each week for `weeklyWeeks` weeks (0: no weekly copies).
 */
export const DailyWeeklyRuleSchema = z.object({
	dailyDays: z.number().int().min(1).max(MAX_RETENTION_DAYS),
	kind: z.literal("daily-weekly"),
	weeklyWeeks: z
		.number()
		.int()
		.min(0)
		.max(Math.floor(MAX_RETENTION_DAYS / DAYS_PER_WEEK)),
});

export const BackupRetentionRuleSchema = z.discriminatedUnion("kind", [
	KeepLastRuleSchema,
	DailyWeeklyRuleSchema,
]);
export type BackupRetentionRule = z.infer<typeof BackupRetentionRuleSchema>;

/** What a server's plan allows a rule to ask for. */
export interface RetentionLimits {
	/** Kept offsite backups of the plan (`Plan.backupSlots`). */
	keptBackups: number;
	/** Days an offsite copy lives (`Plan.backupRetentionDays`; 0: until deleted). */
	retentionDays: number;
}

/**
 * The rule a server starts with: keep as many copies as the plan includes,
 * which is what the slot rotation did before there was a rule.
 */
export function defaultRetentionRule(
	limits: Pick<RetentionLimits, "keptBackups">
): BackupRetentionRule {
	return { count: Math.max(1, limits.keptBackups), kind: "keep-last" };
}

/**
 * The most copies a rule can keep at once. A daily and weekly rule keeps
 * one copy per day and one per week, and the newest copy counts for both
 * its day and its week.
 */
export function retentionRuleMaxCopies(rule: BackupRetentionRule): number {
	return rule.kind === "keep-last"
		? rule.count
		: rule.dailyDays + Math.max(0, rule.weeklyWeeks - 1);
}

/**
 * Why a rule does not fit the server's plan, in plain words, or null when
 * it fits: no more copies than the plan keeps, no longer than a copy
 * lives.
 */
export function retentionRuleProblem(
	rule: BackupRetentionRule,
	limits: RetentionLimits
): string | null {
	if (limits.keptBackups < 1) {
		return "This plan keeps no offsite backups";
	}
	if (rule.kind === "keep-last") {
		return rule.count > limits.keptBackups
			? `This plan keeps at most ${limits.keptBackups} offsite backups`
			: null;
	}
	if (limits.retentionDays > 0 && rule.dailyDays > limits.retentionDays) {
		return `Offsite backups are kept for ${limits.retentionDays} days on this plan`;
	}
	if (
		limits.retentionDays > 0 &&
		rule.weeklyWeeks * DAYS_PER_WEEK > limits.retentionDays
	) {
		return `Offsite backups are kept for ${limits.retentionDays} days on this plan, so at most ${Math.floor(limits.retentionDays / DAYS_PER_WEEK)} weeks`;
	}
	const copies = retentionRuleMaxCopies(rule);
	if (copies > limits.keptBackups) {
		return `This plan keeps at most ${limits.keptBackups} offsite backups, and this rule can need ${copies}`;
	}
	return null;
}

/** Plain words for a rule ("Keep the last 5 backups"). */
export function retentionRuleLabel(rule: BackupRetentionRule): string {
	if (rule.kind === "keep-last") {
		return rule.count === 1
			? "Keep the last backup"
			: `Keep the last ${rule.count} backups`;
	}
	const daily =
		rule.dailyDays === 1
			? "one a day for 1 day"
			: `one a day for ${rule.dailyDays} days`;
	if (rule.weeklyWeeks === 0) {
		return `Keep ${daily}`;
	}
	const weekly =
		rule.weeklyWeeks === 1
			? "one a week for 1 week"
			: `one a week for ${rule.weeklyWeeks} weeks`;
	return `Keep ${daily} and ${weekly}`;
}

/** One offsite copy as the rule sees it. */
export interface RetentionCopy {
	/** When the backup was made (ms since epoch). */
	createdAt: number;
	id: string;
}

export interface RetentionPlan {
	/** Ids kept, newest first. */
	keep: string[];
	/** Ids the rule removes, newest first. */
	remove: string[];
}

/** Start of the UTC day of `ms`. */
function utcDayStart(ms: number): number {
	return Math.floor(ms / DAY_MS) * DAY_MS;
}

/** Start of the UTC week (Monday) of `ms`. */
function utcWeekStart(ms: number): number {
	const day = utcDayStart(ms);
	// 1 Jan 1970 was a Thursday: getUTCDay() is 0 on Sunday.
	const weekday = (new Date(day).getUTCDay() + 6) % DAYS_PER_WEEK;
	return day - weekday * DAY_MS;
}

/** Newest first; equal times by id, so the plan never depends on input order. */
function newestFirst(copies: readonly RetentionCopy[]): RetentionCopy[] {
	return [...copies].sort(
		(a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1)
	);
}

/** The newest copy of each bucket (`bucketOf` null: outside every bucket). */
function newestPerBucket(
	sorted: readonly RetentionCopy[],
	bucketOf: (copy: RetentionCopy) => number | null
): Set<string> {
	const seen = new Set<number>();
	const ids = new Set<string>();
	for (const copy of sorted) {
		const bucket = bucketOf(copy);
		if (bucket !== null && !seen.has(bucket)) {
			seen.add(bucket);
			ids.add(copy.id);
		}
	}
	return ids;
}

/** Ids a rule keeps by itself (before the newest and "keep" copies are added). */
function ruleKeeps(
	sorted: readonly RetentionCopy[],
	rule: BackupRetentionRule,
	now: number
): Set<string> {
	if (rule.kind === "keep-last") {
		return new Set(sorted.slice(0, rule.count).map((copy) => copy.id));
	}
	const firstDay = utcDayStart(now) - (rule.dailyDays - 1) * DAY_MS;
	const daily = newestPerBucket(sorted, (copy) =>
		copy.createdAt >= firstDay ? utcDayStart(copy.createdAt) : null
	);
	if (rule.weeklyWeeks === 0) {
		return daily;
	}
	const firstWeek = utcWeekStart(now) - (rule.weeklyWeeks - 1) * WEEK_MS;
	const weekly = newestPerBucket(sorted, (copy) =>
		copy.createdAt >= firstWeek ? utcWeekStart(copy.createdAt) : null
	);
	return new Set([...daily, ...weekly]);
}

/**
 * Which offsite copies a rule keeps and removes at `now`. The newest copy
 * and every id in `kept` are always kept, whatever the rule says.
 */
export function retentionPlan(input: {
	copies: readonly RetentionCopy[];
	kept: readonly string[];
	now: number;
	rule: BackupRetentionRule;
}): RetentionPlan {
	const sorted = newestFirst(input.copies);
	const keeps = ruleKeeps(sorted, input.rule, input.now);
	for (const id of input.kept) {
		keeps.add(id);
	}
	const [newest] = sorted;
	if (newest) {
		keeps.add(newest.id);
	}
	const plan: RetentionPlan = { keep: [], remove: [] };
	for (const copy of sorted) {
		(keeps.has(copy.id) ? plan.keep : plan.remove).push(copy.id);
	}
	return plan;
}
