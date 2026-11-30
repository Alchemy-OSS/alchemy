/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	historyLine,
	peakBand,
	runningRuns,
	smoothPath,
} from "./metrics-chart";

const NUMBER = /-?\d+(\.\d+)?/g;
const CLOSED_PATH = /^M.* Z$/;

describe("line chart", () => {
	const numbers = (path: string) => (path.match(NUMBER) ?? []).map(Number);

	test("running stretches split where the server slept", () => {
		expect(runningRuns([1, 2, null, null, 3, null, 4, 5])).toEqual([
			[0, 1],
			[4],
			[6, 7],
		]);
		expect(runningRuns([null, null])).toEqual([]);
	});

	test("the smooth line never goes past its points", () => {
		const points = [
			{ x: 0, y: 90 },
			{ x: 10, y: 1 },
			{ x: 20, y: 90 },
			{ x: 30, y: 1 },
		];
		const ys = numbers(smoothPath(points)).filter((_, i) => i % 2 === 1);
		expect(Math.min(...ys)).toBeGreaterThanOrEqual(1);
		expect(Math.max(...ys)).toBeLessThanOrEqual(90);
	});

	test("asleep time is a dashed floor line, one bucket alone is a dot", () => {
		const chart = historyLine([null, 50, 60, null, null, 40, null], 100, 96);
		expect(chart.line.match(/M/g)?.length).toBe(1);
		expect(chart.dots).toHaveLength(1);
		expect(chart.dots[0]?.y).toBeCloseTo(95 - 0.4 * 94);
		// Starts at the left edge on the floor and ends at the right edge.
		expect(chart.idle.startsWith("M0,95")).toBe(true);
		expect(chart.idle.endsWith("L100,95")).toBe(true);
	});

	test("a server that never ran draws only the floor line", () => {
		const chart = historyLine([null, null, null], 100, 96);
		expect(chart.line).toBe("");
		expect(chart.area).toBe("");
		expect(chart.idle).toBe("M0,95 L100,95");
	});

	test("a server that always ran has no floor line", () => {
		const chart = historyLine([10, 20, 30], 100, 96);
		expect(chart.idle).toBe("");
		expect(chart.area.endsWith("Z")).toBe(true);
	});

	test("the peak band covers running stretches of two or more", () => {
		expect(peakBand([10, null, 20, 30], [15, null, 40, 50], 100, 96)).toMatch(
			CLOSED_PATH
		);
		expect(peakBand([10, null, 20], [15, null, 40], 100, 96)).toBe("");
	});
});
