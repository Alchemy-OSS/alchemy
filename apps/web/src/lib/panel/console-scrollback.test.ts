import { describe, expect, test } from "bun:test";

import { scrollbackToShow } from "./console";

describe("scrollbackToShow", () => {
	test("an empty scrollback after a reconnect keeps the lines on screen", () => {
		expect(scrollbackToShow(["one", "two"], [], 10)).toEqual(["one", "two"]);
	});

	test("a scrollback with lines replaces them, newest first to stay", () => {
		expect(scrollbackToShow(["one"], ["two", "three"], 10)).toEqual([
			"two",
			"three",
		]);
		expect(scrollbackToShow([], ["one", "two", "three"], 2)).toEqual([
			"two",
			"three",
		]);
	});
});
