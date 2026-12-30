import { describe, expect, test } from "bun:test";

import type { ScheduleDto } from "@alchemy/shared/schedules";

import {
	duplicateName,
	duplicateScheduleInput,
	filterSchedules,
	formatRunTime,
	nextCronRuns,
	nextRunText,
	parseCron,
	sortByNextRun,
	untilInWords,
} from "./schedules-pro";

// ---------------------------------------------------------------------------
// Schedules (schedules-pro.ts)
// ---------------------------------------------------------------------------

function schedule(id: string, patch: Partial<ScheduleDto> = {}): ScheduleDto {
	return {
		createdAt: "2026-11-01T00:00:00.000Z",
		createdBy: null,
		cron: "0 4 * * *",
		enabled: true,
		id,
		lastRun: null,
		name: id,
		nextRunAt: "2026-11-21T04:00:00.000Z",
		onlyWhenEmpty: false,
		serverId: "srv",
		steps: [{ action: "restart", type: "power" }],
		timezone: "UTC",
		updatedAt: "2026-11-01T00:00:00.000Z",
		...patch,
	};
}

const iso = (runs: Date[] | null) => runs?.map((run) => run.toISOString());

describe("schedules: reading a cron expression", () => {
	test("lists, ranges, steps and names become sets of values", () => {
		const cron = parseCron("*/15 8-10 1,15 jan,MAR mon-fri");
		expect(cron?.minutes).toEqual([0, 15, 30, 45]);
		expect(cron?.hours).toEqual([8, 9, 10]);
		expect([...(cron?.daysOfMonth ?? [])]).toEqual([1, 15]);
		expect([...(cron?.months ?? [])]).toEqual([1, 3]);
		expect([...(cron?.daysOfWeek ?? [])]).toEqual([1, 2, 3, 4, 5]);
		expect(cron?.dayEither).toBe(true);
	});

	test("7 is Sunday, and a stepped range walks the range", () => {
		expect([...(parseCron("0 0 * * 7")?.daysOfWeek ?? [])]).toEqual([0]);
		expect(parseCron("10-30/10 * * * *")?.minutes).toEqual([10, 20, 30]);
	});

	test("what it cannot read is null, never a guess", () => {
		expect(parseCron("")).toBeNull();
		expect(parseCron("0 4 * *")).toBeNull();
		expect(parseCron("60 4 * * *")).toBeNull();
		expect(parseCron("0 24 * * *")).toBeNull();
		expect(parseCron("0 4 0 * *")).toBeNull();
		expect(parseCron("0 4 * 13 *")).toBeNull();
		expect(parseCron("5/10 * * * *")).toBeNull();
		expect(parseCron("0 4 * * funday")).toBeNull();
		expect(parseCron("0 4 L * *")).toBeNull();
		expect(parseCron("30-10 * * * *")).toBeNull();
		expect(parseCron("*/0 * * * *")).toBeNull();
	});
});

describe("schedules: the next runs of a cron expression", () => {
	const from = Date.parse("2026-11-20T10:07:00.000Z"); // a Friday

	test("every day at 04:00 UTC", () => {
		expect(iso(nextCronRuns("0 4 * * *", "UTC", from, 3))).toEqual([
			"2026-11-21T04:00:00.000Z",
			"2026-11-22T04:00:00.000Z",
			"2026-11-23T04:00:00.000Z",
		]);
	});

	test("a run later the same day comes first, the current minute does not count", () => {
		expect(iso(nextCronRuns("*/30 * * * *", "UTC", from, 2))).toEqual([
			"2026-11-20T10:30:00.000Z",
			"2026-11-20T11:00:00.000Z",
		]);
		const onTheMinute = Date.parse("2026-11-20T10:30:00.000Z");
		expect(iso(nextCronRuns("*/30 * * * *", "UTC", onTheMinute, 1))).toEqual([
			"2026-11-20T11:00:00.000Z",
		]);
	});

	test("the time is on the schedule clock, not UTC", () => {
		// Berlin is UTC+1 in November, New York UTC-5.
		expect(iso(nextCronRuns("0 4 * * *", "Europe/Berlin", from, 1))).toEqual([
			"2026-11-21T03:00:00.000Z",
		]);
		expect(iso(nextCronRuns("0 4 * * *", "America/New_York", from, 1))).toEqual(
			["2026-11-21T09:00:00.000Z"]
		);
	});

	test("weekdays only skips the weekend", () => {
		expect(iso(nextCronRuns("0 12 * * 1-5", "UTC", from, 3))).toEqual([
			"2026-11-20T12:00:00.000Z",
			"2026-11-23T12:00:00.000Z",
			"2026-11-24T12:00:00.000Z",
		]);
	});

	test("day of month and day of week together: either is enough", () => {
		// The 1st of the month or any Monday.
		expect(iso(nextCronRuns("0 0 1 * 1", "UTC", from, 3))).toEqual([
			"2026-11-23T00:00:00.000Z",
			"2026-11-30T00:00:00.000Z",
			"2026-12-01T00:00:00.000Z",
		]);
	});

	test("a month and day far away is still found", () => {
		expect(iso(nextCronRuns("0 0 29 2 *", "UTC", from, 1))).toEqual([
			"2028-02-29T00:00:00.000Z",
		]);
	});

	test("clocks going forward: a time in the skipped hour runs an hour later", () => {
		// Berlin jumps from 02:00 to 03:00 on 29 March 2026.
		const before = Date.parse("2026-03-28T12:00:00.000Z");
		expect(iso(nextCronRuns("30 2 * * *", "Europe/Berlin", before, 2))).toEqual(
			["2026-03-29T01:30:00.000Z", "2026-03-30T00:30:00.000Z"]
		);
		// The offset changes across the jump: 04:00 is 03:00 UTC, then 02:00 UTC.
		expect(iso(nextCronRuns("0 4 * * *", "Europe/Berlin", before, 2))).toEqual([
			"2026-03-29T02:00:00.000Z",
			"2026-03-30T02:00:00.000Z",
		]);
	});

	test("clocks going back: every hour runs twice, a set time once", () => {
		// Berlin goes from 03:00 back to 02:00 on 25 October 2026, at 01:00 UTC.
		const berlin = Date.parse("2026-10-24T23:40:00.000Z");
		expect(
			iso(nextCronRuns("*/30 * * * *", "Europe/Berlin", berlin, 5))
		).toEqual([
			"2026-10-25T00:00:00.000Z",
			"2026-10-25T00:30:00.000Z",
			"2026-10-25T01:00:00.000Z",
			"2026-10-25T01:30:00.000Z",
			"2026-10-25T02:00:00.000Z",
		]);
		expect(iso(nextCronRuns("30 2 * * *", "Europe/Berlin", berlin, 2))).toEqual(
			["2026-10-25T00:30:00.000Z", "2026-10-26T01:30:00.000Z"]
		);
		// New York goes from 02:00 back to 01:00 on 1 November 2026, at 06:00 UTC.
		const newYork = Date.parse("2026-11-01T04:10:00.000Z");
		expect(
			iso(nextCronRuns("0 * * * *", "America/New_York", newYork, 3))
		).toEqual([
			"2026-11-01T05:00:00.000Z",
			"2026-11-01T06:00:00.000Z",
			"2026-11-01T07:00:00.000Z",
		]);
		expect(
			iso(nextCronRuns("30 1 * * *", "America/New_York", newYork, 2))
		).toEqual(["2026-11-01T05:30:00.000Z", "2026-11-02T06:30:00.000Z"]);
	});

	test("an impossible date never runs, an unreadable one is null", () => {
		expect(nextCronRuns("0 0 31 2 *", "UTC", from, 3)).toEqual([]);
		expect(nextCronRuns("nonsense", "UTC", from, 3)).toBeNull();
		expect(nextCronRuns("0 4 * * *", "Mars/Olympus", from, 3)).toBeNull();
	});
});

describe("schedules: the next run in plain words", () => {
	const now = Date.parse("2026-11-20T10:00:00.000Z");
	const at = (text: string) => Date.parse(text);

	test("how far away it is", () => {
		expect(untilInWords(now - 5000, now)).toBe("any moment now");
		expect(untilInWords(now + 30_000, now)).toBe("any moment now");
		expect(untilInWords(now + 60_000, now)).toBe("in 1 minute");
		expect(untilInWords(now + 12 * 60_000, now)).toBe("in 12 minutes");
		expect(untilInWords(now + 60 * 60_000, now)).toBe("in 1 hour");
		expect(untilInWords(now + 150 * 60_000, now)).toBe("in 2 hours 30 min");
		expect(untilInWords(now + 18 * 3_600_000, now)).toBe("in 18 hours");
		expect(untilInWords(now + 24 * 3_600_000, now)).toBe("in 1 day");
		expect(untilInWords(now + 6 * 86_400_000, now)).toBe("in 6 days");
	});

	test("today, tomorrow, then the date", () => {
		expect(formatRunTime(at("2026-11-20T16:30:00Z"), "UTC", now)).toBe(
			"Today 16:30"
		);
		expect(formatRunTime(at("2026-11-21T04:00:00Z"), "UTC", now)).toBe(
			"Tomorrow 04:00"
		);
		expect(formatRunTime(at("2026-11-19T04:00:00Z"), "UTC", now)).toBe(
			"Yesterday 04:00"
		);
		expect(formatRunTime(at("2026-11-30T04:00:00Z"), "UTC", now)).toBe(
			"Mon 30 Nov, 04:00"
		);
		expect(formatRunTime(at("2027-01-04T04:00:00Z"), "UTC", now)).toBe(
			"Mon 4 Jan 2027, 04:00"
		);
	});

	test("the day follows the zone, not UTC", () => {
		// 23:30 UTC on the 20th is already the 21st in Berlin.
		const instant = at("2026-11-20T23:30:00Z");
		expect(formatRunTime(instant, "UTC", now)).toBe("Today 23:30");
		expect(formatRunTime(instant, "Europe/Berlin", now)).toBe("Tomorrow 00:30");
	});

	test("names the schedule clock only when it differs from the viewer", () => {
		const next = "2026-11-21T03:00:00.000Z";
		expect(nextRunText(next, "Europe/Berlin", "Europe/Berlin", now)).toEqual({
			relative: "in 17 hours",
			when: "Tomorrow 04:00",
			zoned: null,
		});
		expect(nextRunText(next, "Europe/Berlin", "America/New_York", now)).toEqual(
			{
				relative: "in 17 hours",
				when: "Today 22:00",
				zoned: "Tomorrow 04:00 in Europe/Berlin",
			}
		);
		expect(nextRunText(next, "America/New_York", "UTC", now)?.zoned).toBe(
			"Today 22:00 in America/New York"
		);
	});

	test("no next run gives nothing to say", () => {
		expect(nextRunText(null, "UTC", "UTC", now)).toBeNull();
		expect(nextRunText("not a date", "UTC", "UTC", now)).toBeNull();
	});
});

describe("schedules: search, duplicate, order", () => {
	const list = [
		schedule("a", { cron: "0 4 * * *", name: "Nightly restart" }),
		schedule("b", {
			createdBy: { id: "u", name: "Mira" } as ScheduleDto["createdBy"],
			cron: "0 */6 * * *",
			enabled: false,
			name: "World backup",
			nextRunAt: null,
		}),
	];
	const found = (query: string) =>
		filterSchedules(list, query).map((item) => item.id);

	test("an empty search keeps everything", () => {
		expect(found(" ")).toEqual(["a", "b"]);
	});

	test("matches the name, the timing in words, the cron and who made it", () => {
		expect(found("nightly")).toEqual(["a"]);
		expect(found("every 6 hours")).toEqual(["b"]);
		expect(found("*/6")).toEqual(["b"]);
		expect(found("mira")).toEqual(["b"]);
		expect(found("paused")).toEqual(["b"]);
		expect(found("nightly mira")).toEqual([]);
	});

	test("a schedule without a clock is found by what starts it, not by its cron", () => {
		// A stored trigger names a real schedule id: 24 hex digits.
		const backupId = "6b359982da56ac66fed1939e";
		const mixed = [
			...list,
			schedule(backupId, { cron: "0 */6 * * *", name: "Map backup" }),
			schedule("c", {
				cron: "0 4 * * *",
				name: "Tell players",
				trigger: { kind: "after", on: "success", scheduleId: backupId },
			}),
			schedule("d", {
				cron: "0 4 * * *",
				name: "Hello",
				trigger: { event: "server_started", kind: "event" },
			}),
		];
		const matches = (query: string) =>
			filterSchedules(mixed, query).map((item) => item.id);
		expect(matches("every day at 04:00")).toEqual(["a"]);
		expect(matches("after 'map backup'")).toEqual(["c"]);
		expect(matches("server starts")).toEqual(["d"]);
	});

	test("a copy gets a name that is not in use", () => {
		expect(duplicateName("Nightly", ["Nightly"])).toBe("Nightly copy");
		expect(duplicateName("Nightly", ["Nightly", "nightly COPY"])).toBe(
			"Nightly copy 2"
		);
		expect(duplicateName("Nightly copy", ["Nightly", "Nightly copy"])).toBe(
			"Nightly copy 2"
		);
		expect(
			duplicateName("Nightly copy 2", ["Nightly copy", "Nightly copy 2"])
		).toBe("Nightly copy 3");
	});

	test("a long name is cut so the copy still fits in 64 characters", () => {
		const long = "x".repeat(64);
		const copy = duplicateName(long, [long]);
		expect(copy).toHaveLength(64);
		expect(copy.endsWith(" copy")).toBe(true);
	});

	test("the copy keeps the timing and steps and starts paused", () => {
		const source = list[0] as ScheduleDto;
		const input = duplicateScheduleInput(source, list);
		expect(input).toEqual({
			cron: "0 4 * * *",
			enabled: false,
			name: "Nightly restart copy",
			onlyWhenEmpty: false,
			steps: source.steps,
			timezone: "UTC",
		});
		expect(input.steps[0]).not.toBe(source.steps[0]);
	});

	test("the copy of an event, after or one-time schedule keeps what starts it", () => {
		const trigger = { at: "2026-12-31T20:00", kind: "once" } as const;
		const source: ScheduleDto = { ...(list[0] as ScheduleDto), trigger };
		expect(duplicateScheduleInput(source, list).trigger).toEqual(trigger);
	});

	test("soonest first, paused last", () => {
		const order = sortByNextRun([
			schedule("late", { nextRunAt: "2026-11-25T00:00:00.000Z" }),
			schedule("paused", { enabled: false, nextRunAt: null }),
			schedule("soon", { nextRunAt: "2026-11-21T00:00:00.000Z" }),
		]).map((item) => item.id);
		expect(order).toEqual(["soon", "late", "paused"]);
	});
});
