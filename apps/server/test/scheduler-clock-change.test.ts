import { describe, expect, test } from "bun:test";

import { nextRun } from "../src/scheduler/cron";

/** Issue #247: runs of a schedule in the night clocks change. */

/** The next `count` runs, each computed from the one before it. */
function runs(cron: string, timezone: string, from: string, count: number) {
	const out: string[] = [];
	let cursor = new Date(from);
	for (let i = 0; i < count; i += 1) {
		const next = nextRun(cron, timezone, cursor);
		if (!next) {
			break;
		}
		out.push(next.toISOString().slice(0, 16));
		cursor = next;
	}
	return out;
}

describe("clocks going back", () => {
	// Berlin: 03:00 becomes 02:00 on 25 October 2026, at 01:00 UTC.
	test("a schedule for every hour runs in both passes", () => {
		expect(
			runs("*/30 * * * *", "Europe/Berlin", "2026-10-24T23:40:00Z", 5)
		).toEqual([
			"2026-10-25T00:00",
			"2026-10-25T00:30",
			"2026-10-25T01:00",
			"2026-10-25T01:30",
			"2026-10-25T02:00",
		]);
		// New York: 02:00 becomes 01:00 on 1 November 2026, at 06:00 UTC.
		expect(
			runs("0 * * * *", "America/New_York", "2026-11-01T04:10:00Z", 4)
		).toEqual([
			"2026-11-01T05:00",
			"2026-11-01T06:00",
			"2026-11-01T07:00",
			"2026-11-01T08:00",
		]);
	});

	test("a set time runs once that night", () => {
		expect(
			runs("30 2 * * *", "Europe/Berlin", "2026-10-24T20:10:00Z", 3)
		).toEqual(["2026-10-25T00:30", "2026-10-26T01:30", "2026-10-27T01:30"]);
	});

	test("the next run is never in the past", () => {
		for (const cron of ["0 * * * *", "30 2 * * *", "0 4 * * *"]) {
			for (let minute = 0; minute < 180; minute += 5) {
				const after = new Date(Date.UTC(2026, 9, 25, 0, minute));
				const next = nextRun(cron, "Europe/Berlin", after);
				expect(next?.getTime()).toBeGreaterThan(after.getTime());
			}
		}
	});
});

describe("clocks going forward", () => {
	test("a time in the skipped hour runs an hour later", () => {
		// Berlin: 02:00 becomes 03:00 on 29 March 2026, at 01:00 UTC.
		expect(
			runs("30 2 * * *", "Europe/Berlin", "2026-03-28T20:10:00Z", 2)
		).toEqual(["2026-03-29T01:30", "2026-03-30T00:30"]);
		expect(
			runs("0 * * * *", "Europe/Berlin", "2026-03-28T23:10:00Z", 3)
		).toEqual(["2026-03-29T00:00", "2026-03-29T01:00", "2026-03-29T02:00"]);
	});
});
