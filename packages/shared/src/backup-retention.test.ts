import { describe, expect, it } from "bun:test";

import {
	BackupRetentionRuleSchema,
	defaultRetentionRule,
	MAX_RETENTION_COUNT,
	type RetentionCopy,
	retentionPlan,
	retentionRuleProblem,
} from "./backup-retention";

const at = (iso: string): number => Date.parse(iso);
const copy = (id: string, iso: string): RetentionCopy => ({
	createdAt: at(iso),
	id,
});

/** One copy a day at 03:00 UTC from 1 to 20 Nov 2026 (a Sunday is 15 Nov). */
const DAILY = Array.from({ length: 20 }, (_, index) => {
	const day = String(index + 1).padStart(2, "0");
	return copy(`d${day}`, `2026-11-${day}T03:00:00Z`);
});
const NOW = at("2026-11-20T12:00:00Z");

describe("retention plan: keep the last N", () => {
	it("keeps the newest N copies and removes the rest, newest first", () => {
		const plan = retentionPlan({
			copies: DAILY.slice(0, 5),
			kept: [],
			now: NOW,
			rule: { count: 2, kind: "keep-last" },
		});
		expect(plan.keep).toEqual(["d05", "d04"]);
		expect(plan.remove).toEqual(["d03", "d02", "d01"]);
	});

	it("never removes a copy marked keep, and it does not use up N", () => {
		const plan = retentionPlan({
			copies: DAILY.slice(0, 5),
			kept: ["d01"],
			now: NOW,
			rule: { count: 2, kind: "keep-last" },
		});
		expect(plan.keep).toEqual(["d05", "d04", "d01"]);
		expect(plan.remove).toEqual(["d03", "d02"]);
	});

	it("gives the same plan whatever order the copies come in", () => {
		const input = DAILY.slice(0, 6);
		const shuffled = [
			input[3],
			input[0],
			input[5],
			input[1],
			input[4],
			input[2],
		].filter((entry): entry is RetentionCopy => entry !== undefined);
		const rule = { count: 3, kind: "keep-last" } as const;
		expect(
			retentionPlan({ copies: shuffled, kept: [], now: NOW, rule })
		).toEqual(retentionPlan({ copies: input, kept: [], now: NOW, rule }));
	});
});

describe("retention plan: daily and weekly", () => {
	it("keeps the newest copy of each of the last D days", () => {
		const twoADay = [
			...DAILY.slice(15),
			copy("d20-late", "2026-11-20T09:00:00Z"),
			copy("d19-late", "2026-11-19T22:00:00Z"),
		];
		const plan = retentionPlan({
			copies: twoADay,
			kept: [],
			now: NOW,
			rule: { dailyDays: 3, kind: "daily-weekly", weeklyWeeks: 0 },
		});
		expect(plan.keep).toEqual(["d20-late", "d19-late", "d18"]);
		expect(plan.remove).toEqual(["d20", "d19", "d17", "d16"]);
	});

	it("adds the newest copy of each of the last W weeks (weeks start on Monday, UTC)", () => {
		const plan = retentionPlan({
			copies: DAILY,
			kept: [],
			now: NOW,
			rule: { dailyDays: 2, kind: "daily-weekly", weeklyWeeks: 3 },
		});
		// Days: 20 and 19 Nov. Weeks: 16-22 Nov (20), 9-15 Nov (15), 2-8 Nov (08).
		expect(plan.keep).toEqual(["d20", "d19", "d15", "d08"]);
		expect(plan.remove).toHaveLength(16);
		expect(plan.remove).not.toContain("d20");
	});

	it("never removes the newest copy, even when it is older than every window", () => {
		const plan = retentionPlan({
			copies: [
				copy("old", "2026-09-01T00:00:00Z"),
				copy("older", "2026-08-01T00:00:00Z"),
			],
			kept: [],
			now: NOW,
			rule: { dailyDays: 1, kind: "daily-weekly", weeklyWeeks: 1 },
		});
		expect(plan.keep).toEqual(["old"]);
		expect(plan.remove).toEqual(["older"]);
	});

	it("never removes a copy marked keep outside every window", () => {
		const plan = retentionPlan({
			copies: DAILY,
			kept: ["d01"],
			now: NOW,
			rule: { dailyDays: 1, kind: "daily-weekly", weeklyWeeks: 0 },
		});
		expect(plan.keep).toEqual(["d20", "d01"]);
		expect(plan.remove).not.toContain("d01");
	});

	it("keeps nothing extra and removes nothing when there are no copies", () => {
		expect(
			retentionPlan({
				copies: [],
				kept: ["gone"],
				now: NOW,
				rule: { count: 1, kind: "keep-last" },
			})
		).toEqual({ keep: [], remove: [] });
	});
});

describe("retention rule limits", () => {
	const limits = { keptBackups: 5, retentionDays: 14 };

	it("accepts a rule inside the plan", () => {
		expect(
			retentionRuleProblem({ count: 5, kind: "keep-last" }, limits)
		).toBeNull();
		expect(
			retentionRuleProblem(
				{ dailyDays: 4, kind: "daily-weekly", weeklyWeeks: 2 },
				limits
			)
		).toBeNull();
	});

	it("refuses more copies than the plan keeps", () => {
		expect(retentionRuleProblem({ count: 6, kind: "keep-last" }, limits)).toBe(
			"This plan keeps at most 5 offsite backups"
		);
		// verify-A: one a day for 7 days can never fit 5 kept backups.
		expect(
			retentionRuleProblem(
				{ dailyDays: 7, kind: "daily-weekly", weeklyWeeks: 0 },
				limits
			)
		).toBe(
			"This plan keeps at most 5 offsite backups, and this rule can need 7"
		);
		expect(
			retentionRuleProblem(
				{ dailyDays: 5, kind: "daily-weekly", weeklyWeeks: 2 },
				limits
			)
		).toContain("can need 6");
	});

	it("refuses days or weeks longer than an offsite copy lives", () => {
		expect(
			retentionRuleProblem(
				{ dailyDays: 15, kind: "daily-weekly", weeklyWeeks: 0 },
				limits
			)
		).toContain("14 days");
		expect(
			retentionRuleProblem(
				{ dailyDays: 7, kind: "daily-weekly", weeklyWeeks: 3 },
				limits
			)
		).toContain("at most 2 weeks");
	});

	it("refuses every rule on a plan without kept backups", () => {
		expect(
			retentionRuleProblem(
				{ count: 1, kind: "keep-last" },
				{ keptBackups: 0, retentionDays: 0 }
			)
		).toBe("This plan keeps no offsite backups");
	});

	it("starts a server with as many copies as its plan keeps", () => {
		expect(defaultRetentionRule({ keptBackups: 10 })).toEqual({
			count: 10,
			kind: "keep-last",
		});
	});

	it("rejects a malformed rule at the API boundary", () => {
		expect(
			BackupRetentionRuleSchema.safeParse({ count: 0, kind: "keep-last" })
				.success
		).toBe(false);
		expect(
			BackupRetentionRuleSchema.safeParse({
				count: MAX_RETENTION_COUNT + 1,
				kind: "keep-last",
			}).success
		).toBe(false);
		expect(
			BackupRetentionRuleSchema.safeParse({ count: 3, kind: "forever" }).success
		).toBe(false);
	});
});
