import { describe, expect, test } from "bun:test";

import { validateCron } from "../src/scheduler/cron";

/** Issue #282: the 5 minute rule does not depend on when you save. */

const HOUR = Date.UTC(2026, 10, 24, 12);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);

/** Every answer the check gives over one hour. */
const answers = (cron: string) => [
	...new Set(
		MINUTES.map((minute) =>
			validateCron(cron, "UTC", new Date(HOUR + minute * 60_000))
		)
	),
];

describe("schedules run at most every 5 minutes", () => {
	test("an uneven step is refused at any minute, with its close times", () => {
		expect(answers("*/7 * * * *")).toEqual([
			"Schedules may run at most every 5 minutes; this one runs at 00:56 and 01:00",
		]);
	});

	test("close times on a far day are refused", () => {
		expect(answers("0,2,30 4,5 1 1 *")).toEqual([
			"Schedules may run at most every 5 minutes; this one runs at 04:00 and 04:02",
		]);
	});

	test("over midnight only when it runs every day", () => {
		expect(validateCron("0,58 0,23 * * *", "UTC")).toContain(
			"runs at 23:58 and 00:00"
		);
		expect(validateCron("0,58 0,23 1 * *", "UTC")).toBeNull();
	});

	test("patterns that keep the distance stay allowed", () => {
		for (const cron of [
			"*/5 * * * *",
			"*/11 * * * *",
			"*/45 * * * *",
			"0,30 2 * * *",
			"0 */5 * * mon-fri",
			"0 4 29 2 *",
		]) {
			expect(validateCron(cron, "UTC")).toBeNull();
		}
	});
});
