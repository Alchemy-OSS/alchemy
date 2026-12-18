import { describe, expect, test } from "bun:test";

import { newConsoleLines } from "./panel-fallback";

describe("newConsoleLines", () => {
	test("nothing new", () => {
		expect(newConsoleLines(["a", "b"], ["a", "b"])).toEqual([]);
	});

	test("lines added at the end", () => {
		expect(newConsoleLines(["a", "b"], ["a", "b", "c", "d"])).toEqual([
			"c",
			"d",
		]);
	});

	test("oldest lines scrolled out of the read", () => {
		expect(newConsoleLines(["a", "b", "c"], ["b", "c", "d"])).toEqual(["d"]);
		expect(newConsoleLines(["a", "b", "c"], ["c", "d", "e"])).toEqual([
			"d",
			"e",
		]);
	});

	test("no overlap: show the new read whole", () => {
		expect(newConsoleLines(["a", "b"], ["x", "y"])).toBeNull();
		expect(newConsoleLines([], ["x"])).toBeNull();
	});

	test("both empty", () => {
		expect(newConsoleLines([], [])).toEqual([]);
	});
});
