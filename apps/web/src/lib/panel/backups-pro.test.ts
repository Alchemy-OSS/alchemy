import { describe, expect, test } from "bun:test";

import type { BackupRecordDto } from "@alchemy/shared/backups-offsite";
import type { ScheduleDto } from "@alchemy/shared/schedules";

import {
	ACTIVITY_CATEGORY_LABELS,
	type ActivityFilter,
	type ActivityLike,
	activityCategory,
	activityCsv,
	activityDetails,
	activityFacets,
	activityPerson,
	activityTarget,
	dayLabel,
	filterActivity,
	groupByDay,
	isFiltering,
	NO_ACTIVITY_FILTER,
} from "./activity-pro";
import {
	ariaSort,
	backupCountLabel,
	backupTotals,
	bulkDeletePlan,
	bulkDeleteResultText,
	canDeleteBackup,
	createPageKeys,
	DEFAULT_BACKUP_SORT,
	filterBackups,
	nextBackupSort,
	pruneSelection,
	restoreImpact,
	selectAllState,
	sortBackupsBy,
	spanInWords,
	toggleSelected,
} from "./backups-pro";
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

function backup(
	id: string,
	patch: Partial<BackupRecordDto> = {}
): BackupRecordDto {
	return {
		createdAt: "2026-11-20T10:00:00.000Z",
		createdBy: null,
		error: null,
		id,
		localVerifiedAt: null,
		location: "local",
		name: id,
		remote: null,
		scheduleId: null,
		sha256: null,
		sizeBytes: 100,
		status: "ready",
		...patch,
	};
}

const ids = (list: readonly BackupRecordDto[]) => list.map((b) => b.id);

describe("backups: sort", () => {
	const list = [
		backup("a", { createdAt: "2026-11-01T00:00:00.000Z", name: "world 10", sizeBytes: 5 }),
		backup("b", { createdAt: "2026-11-03T00:00:00.000Z", name: "World 2", sizeBytes: 50 }),
		backup("c", { createdAt: "2026-11-02T00:00:00.000Z", name: "alpha", sizeBytes: 50 }),
	];

	test("the default is newest first", () => {
		expect(ids(sortBackupsBy(list, DEFAULT_BACKUP_SORT))).toEqual(["b", "c", "a"]);
	});

	test("names sort without case and with numbers in order", () => {
		expect(ids(sortBackupsBy(list, { dir: "asc", key: "name" }))).toEqual([
			"c",
			"b",
			"a",
		]);
	});

	test("equal sizes fall back to newest first in both directions", () => {
		expect(ids(sortBackupsBy(list, { dir: "desc", key: "size" }))).toEqual([
			"b",
			"c",
			"a",
		]);
		expect(ids(sortBackupsBy(list, { dir: "asc", key: "size" }))).toEqual([
			"a",
			"b",
			"c",
		]);
	});

	test("sorting does not change the list it was given", () => {
		sortBackupsBy(list, { dir: "asc", key: "name" });
		expect(ids(list)).toEqual(["a", "b", "c"]);
	});

	test("a new column starts in its natural direction, the same one flips", () => {
		expect(nextBackupSort(DEFAULT_BACKUP_SORT, "name")).toEqual({
			dir: "asc",
			key: "name",
		});
		expect(nextBackupSort(DEFAULT_BACKUP_SORT, "size")).toEqual({
			dir: "desc",
			key: "size",
		});
		expect(nextBackupSort(DEFAULT_BACKUP_SORT, "created")).toEqual({
			dir: "asc",
			key: "created",
		});
	});

	test("aria-sort names only the sorted column", () => {
		expect(ariaSort(DEFAULT_BACKUP_SORT, "created")).toBe("descending");
		expect(ariaSort({ dir: "asc", key: "name" }, "name")).toBe("ascending");
		expect(ariaSort(DEFAULT_BACKUP_SORT, "name")).toBe("none");
	});
});

describe("backups: search", () => {
	const list = [
		backup("a", { createdBy: { id: "u1", name: "Mira" }, name: "before-update" }),
		backup("b", { location: "remote", name: "weekly", scheduleId: "s1" }),
		backup("c", { error: "disk full", location: "both", name: "nightly", status: "failed" }),
	];

	test("an empty search keeps everything", () => {
		expect(ids(filterBackups(list, "  "))).toEqual(["a", "b", "c"]);
	});

	test("matches the name and who made it, in any case", () => {
		expect(ids(filterBackups(list, "UPDATE"))).toEqual(["a"]);
		expect(ids(filterBackups(list, "mira"))).toEqual(["a"]);
	});

	test("matches where it is kept, its status and its error", () => {
		expect(ids(filterBackups(list, "offsite"))).toEqual(["b", "c"]);
		expect(ids(filterBackups(list, "local"))).toEqual(["a", "c"]);
		expect(ids(filterBackups(list, "failed"))).toEqual(["c"]);
		expect(ids(filterBackups(list, "disk"))).toEqual(["c"]);
		expect(ids(filterBackups(list, "scheduled"))).toEqual(["b"]);
	});

	test("every word has to match", () => {
		expect(ids(filterBackups(list, "offsite nightly"))).toEqual(["c"]);
		expect(ids(filterBackups(list, "offsite mira"))).toEqual([]);
	});
});

describe("backups: totals", () => {
	test("counts local bytes of ready archives only", () => {
		const totals = backupTotals([
			backup("a", { sizeBytes: 10 }),
			backup("b", { location: "both", sizeBytes: 20 }),
			backup("c", { location: "remote", sizeBytes: 40 }),
			backup("d", { sizeBytes: 80, status: "creating" }),
			backup("e", { sizeBytes: 0, status: "failed" }),
		]);
		expect(totals).toEqual({ count: 5, failed: 1, localBytes: 30, offsite: 2 });
	});

	test("the count says how many a search left", () => {
		expect(backupCountLabel(1, 1)).toBe("1 backup");
		expect(backupCountLabel(14, 14)).toBe("14 backups");
		expect(backupCountLabel(2, 14)).toBe("2 of 14 backups");
		expect(backupCountLabel(0, 0)).toBe("0 backups");
	});
});

describe("backups: selection and bulk delete", () => {
	const awake = { agentOnline: true };
	const asleep = { agentOnline: false };

	test("a busy backup cannot be deleted, an offsite one can while asleep", () => {
		expect(canDeleteBackup(backup("a"), awake)).toBe(true);
		expect(canDeleteBackup(backup("a", { status: "creating" }), awake)).toBe(false);
		expect(canDeleteBackup(backup("a"), asleep)).toBe(false);
		expect(canDeleteBackup(backup("a", { location: "both" }), asleep)).toBe(false);
		expect(canDeleteBackup(backup("a", { location: "remote" }), asleep)).toBe(true);
	});

	test("toggling returns a new set", () => {
		const start = new Set(["a"]);
		const added = toggleSelected(start, "b", true);
		expect([...added].sort()).toEqual(["a", "b"]);
		expect([...toggleSelected(added, "a", false)]).toEqual(["b"]);
		expect([...start]).toEqual(["a"]);
	});

	test("ids that left the list are dropped", () => {
		const kept = pruneSelection(new Set(["a", "gone"]), [backup("a"), backup("b")]);
		expect([...kept]).toEqual(["a"]);
	});

	test("select all is checked, mixed or empty", () => {
		expect(selectAllState(new Set(), ["a", "b"])).toBe("none");
		expect(selectAllState(new Set(["a"]), ["a", "b"])).toBe("some");
		expect(selectAllState(new Set(["a", "b", "x"]), ["a", "b"])).toBe("all");
		expect(selectAllState(new Set(["a"]), [])).toBe("none");
	});

	test("the plan skips busy backups and adds up what is freed", () => {
		const list = [
			backup("a", { sizeBytes: 10 }),
			backup("b", { location: "both", sizeBytes: 20 }),
			backup("c", { location: "remote", sizeBytes: 40 }),
			backup("d", { status: "uploading" }),
			backup("e", { sizeBytes: 999 }),
		];
		const plan = bulkDeletePlan(list, new Set(["a", "b", "c", "d"]), awake);
		expect(ids(plan.targets)).toEqual(["a", "b", "c"]);
		expect(ids(plan.skipped)).toEqual(["d"]);
		expect(plan.localBytes).toBe(30);
		expect(plan.offsiteCopies).toBe(2);
	});

	test("while asleep only offsite-only backups are deleted", () => {
		const list = [backup("a"), backup("c", { location: "remote" })];
		const plan = bulkDeletePlan(list, new Set(["a", "c"]), asleep);
		expect(ids(plan.targets)).toEqual(["c"]);
		expect(ids(plan.skipped)).toEqual(["a"]);
		expect(plan.localBytes).toBe(0);
	});

	test("the result says what happened", () => {
		expect(bulkDeleteResultText(1, 0)).toBe("Deleted 1 backup");
		expect(bulkDeleteResultText(3, 0)).toBe("Deleted 3 backups");
		expect(bulkDeleteResultText(0, 2)).toBe("Could not delete 2 backups");
		expect(bulkDeleteResultText(2, 1)).toBe(
			"Deleted 2 backups, 1 could not be deleted"
		);
	});
});

describe("backups: restore confirmation", () => {
	const now = Date.parse("2026-11-20T13:30:00.000Z");

	test("spans read as plain words", () => {
		expect(spanInWords(-5)).toBe("less than a minute");
		expect(spanInWords(59_000)).toBe("less than a minute");
		expect(spanInWords(60_000)).toBe("1 minute");
		expect(spanInWords(59 * 60_000)).toBe("59 minutes");
		expect(spanInWords(60 * 60_000)).toBe("1 hour");
		expect(spanInWords(47 * 3_600_000)).toBe("47 hours");
		expect(spanInWords(48 * 3_600_000)).toBe("2 days");
	});

	test("says how much recent work is lost", () => {
		const target = backup("a", { createdAt: "2026-11-20T10:00:00.000Z" });
		expect(restoreImpact(target, [target], now).lostSpan).toBe("3 hours");
	});

	test("with nothing newer the current state has no backup", () => {
		const target = backup("a", { createdAt: "2026-11-20T10:00:00.000Z" });
		const older = backup("old", { createdAt: "2026-11-19T10:00:00.000Z" });
		const impact = restoreImpact(target, [older, target], now);
		expect(impact.newer).toBeNull();
		expect(impact.unprotected).toBe(true);
	});

	test("names the newest ready backup made after it", () => {
		const target = backup("a", { createdAt: "2026-11-20T10:00:00.000Z" });
		const list = [
			target,
			backup("n1", { createdAt: "2026-11-20T11:00:00.000Z", name: "eleven" }),
			backup("n2", { createdAt: "2026-11-20T13:00:00.000Z", name: "thirteen" }),
			backup("n3", {
				createdAt: "2026-11-20T13:20:00.000Z",
				name: "still creating",
				status: "creating",
			}),
		];
		const impact = restoreImpact(target, list, now);
		expect(impact.newer).toEqual({ age: "30 minutes", name: "thirteen" });
		expect(impact.unprotected).toBe(false);
	});
});

describe("page shortcut keys", () => {
	const plain = (key: string) => ({
		altKey: false,
		ctrlKey: false,
		key,
		metaKey: false,
	});

	test("a plain key comes back in lower case", () => {
		const match = createPageKeys(() => 0);
		expect(match(plain("N"), false)).toBe("n");
		expect(match(plain("Escape"), false)).toBe("escape");
	});

	test("modified, repeated and typed keys are ignored", () => {
		const match = createPageKeys(() => 0);
		expect(match({ ...plain("n"), ctrlKey: true }, false)).toBeNull();
		expect(match({ ...plain("n"), metaKey: true }, false)).toBeNull();
		expect(match({ ...plain("n"), altKey: true }, false)).toBeNull();
		expect(match({ ...plain("n"), repeat: true }, false)).toBeNull();
		expect(match(plain("n"), true)).toBeNull();
	});

	test("the key after G belongs to go-to-section", () => {
		let clock = 1000;
		const match = createPageKeys(() => clock);
		expect(match(plain("g"), false)).toBeNull();
		clock += 300;
		expect(match(plain("f"), false)).toBeNull();
		clock += 300;
		expect(match(plain("f"), false)).toBe("f");
	});

	test("G times out, and typing in a field cancels it", () => {
		let clock = 1000;
		const match = createPageKeys(() => clock);
		match(plain("g"), false);
		clock += 5000;
		expect(match(plain("f"), false)).toBe("f");
		match(plain("g"), false);
		match(plain("x"), true);
		expect(match(plain("n"), false)).toBe("n");
	});
});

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
		expect(
			iso(nextCronRuns("0 4 * * *", "America/New_York", from, 1))
		).toEqual(["2026-11-21T09:00:00.000Z"]);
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

	test("clocks going forward: the skipped hour does not run that day", () => {
		// Berlin jumps from 02:00 to 03:00 on 29 March 2026.
		const before = Date.parse("2026-03-28T12:00:00.000Z");
		expect(
			iso(nextCronRuns("30 2 * * *", "Europe/Berlin", before, 2))
		).toEqual(["2026-03-30T00:30:00.000Z", "2026-03-31T00:30:00.000Z"]);
		// The offset changes across the jump: 04:00 is 03:00 UTC, then 02:00 UTC.
		expect(iso(nextCronRuns("0 4 * * *", "Europe/Berlin", before, 2))).toEqual(
			["2026-03-29T02:00:00.000Z", "2026-03-30T02:00:00.000Z"]
		);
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

	test("soonest first, paused last", () => {
		const order = sortByNextRun([
			schedule("late", { nextRunAt: "2026-11-25T00:00:00.000Z" }),
			schedule("paused", { enabled: false, nextRunAt: null }),
			schedule("soon", { nextRunAt: "2026-11-21T00:00:00.000Z" }),
		]).map((item) => item.id);
		expect(order).toEqual(["soon", "late", "paused"]);
	});
});

// ---------------------------------------------------------------------------
// Activity (activity-pro.ts)
// ---------------------------------------------------------------------------

function entry(id: string, patch: Partial<ActivityLike> = {}): ActivityLike {
	return {
		actor: null,
		actorType: "system",
		createdAt: "2026-11-20T10:00:00.000Z",
		id,
		message: id,
		type: "server.created",
		...patch,
	};
}

const mira = { email: "mira@example.com", id: "u1", name: "Mira" };

describe("activity: categories and where an entry leads", () => {
	test("types fall into a few plain categories", () => {
		expect(activityCategory("power.start")).toBe("power");
		expect(activityCategory("server.hibernate")).toBe("power");
		expect(activityCategory("server.auto_hibernate")).toBe("power");
		expect(activityCategory("server.autowake")).toBe("power");
		expect(activityCategory("backup.create")).toBe("backups");
		expect(activityCategory("schedule.run")).toBe("schedules");
		expect(activityCategory("schedules.disabled_on_revoke")).toBe("schedules");
		expect(activityCategory("files.write")).toBe("files");
		expect(activityCategory("sftp.login")).toBe("files");
		expect(activityCategory("mods.install")).toBe("mods");
		expect(activityCategory("members.invited")).toBe("access");
		expect(activityCategory("billing.paid")).toBe("billing");
		expect(activityCategory("server.plan_changed")).toBe("billing");
		expect(activityCategory("server.updated")).toBe("settings");
		expect(activityCategory("notifications.created")).toBe("settings");
		expect(activityCategory("server.disk_low")).toBe("server");
		expect(activityCategory("provision.deploy.started")).toBe("server");
		expect(activityCategory("Something.New")).toBe("other");
	});

	test("every category has a label", () => {
		for (const type of ["power.start", "x.y", "trial.ended"]) {
			expect(ACTIVITY_CATEGORY_LABELS[activityCategory(type)]).toBeTruthy();
		}
	});

	test("an entry links to the section that holds what it is about", () => {
		expect(activityTarget("backup.restore")).toEqual({
			label: "Open backups",
			segment: "backups",
		});
		expect(activityTarget("schedule.run")?.segment).toBe("schedules");
		expect(activityTarget("files.write")?.segment).toBe("files");
		expect(activityTarget("members.invited")?.segment).toBe("settings");
		expect(activityTarget("power.crashed")?.segment).toBe("console");
		expect(activityTarget("server.disk_low")).toEqual({
			label: "Open files",
			segment: "files",
		});
	});

	test("an entry about nothing you can open has no link", () => {
		expect(activityTarget("server.created")).toBeNull();
		expect(activityTarget("something.new")).toBeNull();
	});
});

describe("activity: people, filters and search", () => {
	const list = [
		entry("a", { actor: mira, actorType: "user", ip: "10.0.0.7", message: "Power start", type: "power.start" }),
		entry("b", { actor: mira, actorType: "api_key", message: "Created backup nightly", type: "backup.create" }),
		entry("c", { actorType: "schedule", message: "Ran Nightly restart", type: "schedule.run" }),
		entry("d", { message: "Disk 97.5% full", metadata: { usedPct: 97.5 }, type: "server.disk_low" }),
		entry("e", { actorType: undefined, message: "Old entry", type: "server.created" }),
	];
	const found = (filter: Partial<ActivityFilter>) =>
		filterActivity(list, { ...NO_ACTIVITY_FILTER, ...filter }).map(
			(item) => item.id
		);

	test("a person is the member when known, else the kind of automation", () => {
		expect(activityPerson(list[0] as ActivityLike)).toEqual({ id: "u1", label: "Mira" });
		expect(activityPerson(list[1] as ActivityLike).id).toBe("u1");
		expect(activityPerson(list[2] as ActivityLike)).toEqual({
			id: "auto:schedule",
			label: "Schedules",
		});
		expect(activityPerson(list[3] as ActivityLike)).toEqual({
			id: "auto:system",
			label: "System",
		});
		expect(activityPerson(list[4] as ActivityLike).id).toBe("auto:system");
	});

	test("facets count what occurs, most frequent first", () => {
		const facets = activityFacets(list);
		expect(facets.people).toEqual([
			{ count: 2, id: "u1", label: "Mira" },
			{ count: 2, id: "auto:system", label: "System" },
			{ count: 1, id: "auto:schedule", label: "Schedules" },
		]);
		expect(facets.categories[0]).toEqual({ count: 2, id: "server", label: "Server" });
		expect(facets.categories.map((facet) => facet.id).sort()).toEqual([
			"backups",
			"power",
			"schedules",
			"server",
		]);
	});

	test("no filter keeps everything, in order", () => {
		expect(found({})).toEqual(["a", "b", "c", "d", "e"]);
		expect(isFiltering(NO_ACTIVITY_FILTER)).toBe(false);
		expect(isFiltering({ ...NO_ACTIVITY_FILTER, query: "  " })).toBe(false);
		expect(isFiltering({ ...NO_ACTIVITY_FILTER, person: "u1" })).toBe(true);
	});

	test("by type, by person, and both", () => {
		expect(found({ category: "server" })).toEqual(["d", "e"]);
		expect(found({ person: "u1" })).toEqual(["a", "b"]);
		expect(found({ person: "auto:system" })).toEqual(["d", "e"]);
		expect(found({ category: "backups", person: "u1" })).toEqual(["b"]);
		expect(found({ category: "mods" })).toEqual([]);
	});

	test("search reads the message, type, person, IP and details", () => {
		expect(found({ query: "NIGHTLY" })).toEqual(["b", "c"]);
		expect(found({ query: "power.start" })).toEqual(["a"]);
		expect(found({ query: "mira" })).toEqual(["a", "b"]);
		expect(found({ query: "mira@example" })).toEqual(["a", "b"]);
		expect(found({ query: "10.0.0.7" })).toEqual(["a"]);
		expect(found({ query: "usedpct" })).toEqual(["d"]);
		expect(found({ query: "nightly restart" })).toEqual(["c"]);
		expect(found({ person: "u1", query: "nightly" })).toEqual(["b"]);
	});
});

describe("activity: day groups", () => {
	// Local times, so the test holds in any time zone.
	const at = (day: number, hour: number) =>
		new Date(2026, 10, day, hour).toISOString();
	const now = new Date(2026, 10, 20, 15).getTime();

	test("today, yesterday, then the date", () => {
		expect(dayLabel(at(20, 1), now)).toBe("Today");
		expect(dayLabel(at(19, 23), now)).toBe("Yesterday");
		expect(dayLabel(at(18, 12), now)).toBe("Wednesday, November 18");
		expect(dayLabel(new Date(2025, 11, 31, 12).toISOString(), now)).toBe(
			"Wednesday, December 31, 2025"
		);
	});

	test("just after midnight, late last night is yesterday", () => {
		const justAfterMidnight = new Date(2026, 10, 20, 0, 5).getTime();
		expect(dayLabel(at(19, 23), justAfterMidnight)).toBe("Yesterday");
	});

	test("groups keep the order of the entries", () => {
		const groups = groupByDay(
			[
				entry("a", { createdAt: at(20, 14) }),
				entry("b", { createdAt: at(20, 9) }),
				entry("c", { createdAt: at(19, 22) }),
				entry("d", { createdAt: at(12, 8) }),
			],
			now
		);
		expect(groups.map((group) => group.label)).toEqual([
			"Today",
			"Yesterday",
			"Thursday, November 12",
		]);
		expect(groups[0]?.entries.map((item) => item.id)).toEqual(["a", "b"]);
		expect(groupByDay([], now)).toEqual([]);
	});
});

describe("activity: copy and export", () => {
	test("details list what is known and leave out the rest", () => {
		expect(
			activityDetails(
				entry("id1", {
					actor: mira,
					actorType: "user",
					ip: "10.0.0.7",
					message: "Power start",
					metadata: {},
					type: "power.start",
					userAgent: "Firefox",
				})
			)
		).toBe(
			[
				"What: Power start",
				"When: 2026-11-20T10:00:00.000Z",
				"Type: power.start",
				"By: Mira (mira@example.com)",
				"IP: 10.0.0.7",
				"Browser: Firefox",
				"Entry: id1",
			].join("\n")
		);
		expect(
			activityDetails(
				entry("id2", { message: "Disk full", metadata: { usedPct: 97.5 } })
			)
		).toBe(
			[
				"What: Disk full",
				"When: 2026-11-20T10:00:00.000Z",
				"Type: server.created",
				"By: System",
				'Details: {"usedPct":97.5}',
				"Entry: id2",
			].join("\n")
		);
	});

	test("CSV quotes what needs it and defuses formulas", () => {
		const csv = activityCsv([
			entry("a", { actor: mira, message: 'Said "hi", twice', type: "console.command" }),
			entry("b", { ip: "10.0.0.7", message: "=SUM(A1)", metadata: { a: 1 } }),
		]);
		expect(csv.split("\r\n")).toEqual([
			"time,type,by,message,ip,details",
			'2026-11-20T10:00:00.000Z,console.command,Mira,"Said ""hi"", twice",,',
			'2026-11-20T10:00:00.000Z,server.created,System,\'=SUM(A1),10.0.0.7,"{""a"":1}"',
		]);
	});
});
