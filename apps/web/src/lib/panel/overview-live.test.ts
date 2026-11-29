import { describe, expect, test } from "bun:test";

import {
	appendTail,
	backupIsStale,
	EMPTY_TAIL,
	latestBackup,
	lineLevel,
	nextSchedule,
	summarizeNames,
} from "./overview-live";

const ESC = String.fromCharCode(27);

describe("lineLevel", () => {
	test("spots errors and warnings", () => {
		expect(lineLevel("[12:00:01] [Server thread/ERROR]: boom")).toBe("error");
		expect(lineLevel("java.lang.NullPointerException: x")).toBe("error");
		expect(lineLevel("[12:00:01] [Server thread/WARN]: slow tick")).toBe(
			"warn"
		);
		expect(lineLevel("WARNING: low memory")).toBe("warn");
	});
	test("leaves normal lines alone", () => {
		expect(lineLevel("[12:00:01] [Server thread/INFO]: Done (3.2s)!")).toBe(
			null
		);
		expect(lineLevel("Steve joined the game")).toBe(null);
	});
});

describe("appendTail", () => {
	test("keeps the newest lines and stable ids", () => {
		let tail = appendTail(EMPTY_TAIL, ["a", "b", "c"], 2);
		expect(tail.lines.map((line) => line.text)).toEqual(["b", "c"]);
		expect(tail.lines.map((line) => line.id)).toEqual([1, 2]);
		tail = appendTail(tail, ["d"], 2);
		expect(tail.lines.map((line) => line.text)).toEqual(["c", "d"]);
		expect(tail.lines.map((line) => line.id)).toEqual([2, 3]);
	});
	test("drops blank lines and colour codes", () => {
		const tail = appendTail(
			EMPTY_TAIL,
			["", "   ", `${ESC}[31mred${ESC}[0m  `],
			10
		);
		expect(tail.lines).toEqual([{ id: 0, level: null, text: "red" }]);
	});
	test("returns the same state when nothing was added", () => {
		const tail = appendTail(EMPTY_TAIL, ["x"], 5);
		expect(appendTail(tail, ["", " "], 5)).toBe(tail);
	});
});

describe("summarizeNames", () => {
	test("reads naturally for any count", () => {
		expect(summarizeNames([])).toBe("");
		expect(summarizeNames(["Steve"])).toBe("Steve");
		expect(summarizeNames(["Steve", "Alex"])).toBe("Steve and Alex");
		expect(summarizeNames(["Steve", "Alex", "Jeb"])).toBe(
			"Steve, Alex and 1 more"
		);
		expect(summarizeNames(["a", "b", "c", "d"], 3)).toBe("a, b, c and 1 more");
	});
});

describe("latestBackup", () => {
	test("picks the newest finished backup", () => {
		const backups = [
			{
				createdAt: "2026-11-20T00:00:00Z",
				name: "old",
				sizeBytes: 1,
				status: "ready",
			},
			{
				createdAt: "2026-11-27T00:00:00Z",
				name: "new",
				sizeBytes: 2,
				status: "ready",
			},
			{
				createdAt: "2026-11-28T00:00:00Z",
				name: "running",
				sizeBytes: 0,
				status: "creating",
			},
		];
		expect(latestBackup(backups)?.name).toBe("new");
		expect(latestBackup([])).toBe(null);
	});
});

describe("nextSchedule", () => {
	const now = new Date("2026-11-28T00:00:00Z").getTime();
	test("picks the soonest enabled schedule", () => {
		const schedules = [
			{ enabled: true, name: "later", nextRunAt: "2026-11-29T00:00:00Z" },
			{ enabled: true, name: "soon", nextRunAt: "2026-11-28T04:00:00Z" },
			{ enabled: false, name: "off", nextRunAt: "2026-11-28T01:00:00Z" },
			{ enabled: true, name: "none", nextRunAt: null },
			{ enabled: true, name: "past", nextRunAt: "2026-11-27T00:00:00Z" },
		];
		expect(nextSchedule(schedules, now)?.name).toBe("soon");
	});
	test("null when nothing is planned", () => {
		expect(nextSchedule([], now)).toBe(null);
		expect(
			nextSchedule([{ enabled: false, name: "x", nextRunAt: null }], now)
		).toBe(null);
	});
});

describe("backupIsStale", () => {
	const now = new Date("2026-11-28T00:00:00Z").getTime();
	test("after a week", () => {
		expect(backupIsStale("2026-11-27T00:00:00Z", now)).toBe(false);
		expect(backupIsStale("2026-11-19T00:00:00Z", now)).toBe(true);
		expect(backupIsStale("nonsense", now)).toBe(false);
	});
});
