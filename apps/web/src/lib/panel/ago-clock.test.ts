import { describe, expect, spyOn, test } from "bun:test";

import {
	AGO_TICK_MS,
	agoClockNow,
	formatAgoAt,
	subscribeAgoClock,
} from "./ago-clock";

const START = Date.UTC(2026, 11, 30, 12, 0, 0);

describe("the clock behind the relative times", () => {
	test("stays the same between two ticks and moves on after one", () => {
		expect(agoClockNow(START + 1)).toBe(START);
		expect(agoClockNow(START + AGO_TICK_MS - 1)).toBe(START);
		expect(agoClockNow(START + AGO_TICK_MS)).toBe(START + AGO_TICK_MS);
	});

	test("something that just happened is now, then gets older", () => {
		const at = START + 6000;
		expect(formatAgoAt(at, agoClockNow(at))).toBe("now");
		expect(formatAgoAt(at, START + 90_000)).toBe("1 minute ago");
		expect(formatAgoAt(at, START + 3 * 3_600_000)).toBe("3 hours ago");
	});

	test("a time further ahead stays ahead", () => {
		expect(formatAgoAt(START + 600_000, START)).toBe("in 10 minutes");
	});

	test("one timer serves every listener and ends with the last one", () => {
		const start = spyOn(globalThis, "setInterval");
		const stop = spyOn(globalThis, "clearInterval");
		const stopFirst = subscribeAgoClock(() => undefined);
		const stopSecond = subscribeAgoClock(() => undefined);
		stopFirst();
		expect(stop).toHaveBeenCalledTimes(0);
		stopSecond();
		expect(start).toHaveBeenCalledTimes(1);
		expect(stop).toHaveBeenCalledTimes(1);
		start.mockRestore();
		stop.mockRestore();
	});
});
