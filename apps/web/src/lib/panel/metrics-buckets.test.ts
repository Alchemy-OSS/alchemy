/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	bucketAt,
	bucketTimeLabel,
	columnGroupSize,
	MAX_CHART_COLUMNS,
	mergeBuckets,
	pointedReading,
	rangeTicks,
} from "./metrics-buckets";

const pt = (avg: number | null, t = "x") => ({
	avg,
	max: avg === null ? null : avg * 2,
	t,
});

describe("columns", () => {
	test("long ranges are joined to fit the column limit", () => {
		expect(columnGroupSize(60)).toBe(2);
		expect(columnGroupSize(96)).toBe(2);
		expect(columnGroupSize(168)).toBe(3);
		expect(columnGroupSize(40)).toBe(1);
		expect(MAX_CHART_COLUMNS).toBe(56);
	});

	test("groups count back from now, so the newest column is whole", () => {
		const merged = mergeBuckets(
			[pt(1, "a"), pt(2, "b"), pt(3, "c"), pt(4, "d"), pt(5, "e")],
			2
		);
		expect(merged.map((point) => point.t)).toEqual(["a", "b", "d"]);
		expect(merged.map((point) => point.avg)).toEqual([1, 2.5, 4.5]);
		expect(merged.at(-1)?.max).toBe(10);
	});

	test("asleep buckets are left out of the average, an all-asleep column stays empty", () => {
		const merged = mergeBuckets([pt(null), pt(4), pt(null), pt(null)], 2);
		expect(merged[0]).toEqual({ avg: 4, max: 8, t: "x" });
		expect(merged[1]).toEqual({ avg: null, max: null, t: "x" });
	});

	test("size 1 keeps the buckets", () => {
		expect(mergeBuckets([pt(1)], 1)).toEqual([pt(1)]);
		expect(mergeBuckets(undefined, 3)).toEqual([]);
	});
});

describe("bucketAt", () => {
	test("maps the pointer to a bucket and clamps the edges", () => {
		expect(bucketAt(0, 4)).toBe(0);
		expect(bucketAt(0.6, 4)).toBe(2);
		expect(bucketAt(1, 4)).toBe(3);
		expect(bucketAt(-0.2, 4)).toBe(0);
		expect(bucketAt(0.5, 0)).toBeNull();
		expect(bucketAt(Number.NaN, 4)).toBeNull();
	});
});

describe("time labels", () => {
	test("7d buckets show weekday, date and time", () => {
		expect(
			bucketTimeLabel("2026-11-28T13:00:00Z", "7d", "en-GB", "Asia/Singapore")
		).toBe("Sat 28 Nov, 21:00");
	});

	test("7d ticks mark each new day", () => {
		const points = Array.from({ length: 28 }, (_, i) => ({
			t: new Date(Date.UTC(2026, 10, 22, 16 + i * 6)).toISOString(),
		}));
		const ticks = rangeTicks(points, "7d", "en-GB", "Asia/Singapore");
		expect(ticks.length).toBe(6);
		expect(ticks.every((tick) => tick.fraction > 0 && tick.fraction < 1)).toBe(
			true
		);
	});
});

describe("pointedReading", () => {
	test("an empty bucket reads as off", () => {
		expect(pointedReading("players", { avg: null, max: null, t: "x" })).toEqual(
			{ sub: "asleep or stopped", value: "Off" }
		);
	});
});
