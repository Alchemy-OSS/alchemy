import { describe, expect, test } from "bun:test";

import { clamp, stripTrailingSlashes, WHITESPACE_RUN } from "./text";

describe("stripTrailingSlashes", () => {
	test("removes every slash at the end and nothing else", () => {
		expect(stripTrailingSlashes("https://a.example/api//")).toBe(
			"https://a.example/api"
		);
		expect(stripTrailingSlashes("https://a.example/api")).toBe(
			"https://a.example/api"
		);
		expect(stripTrailingSlashes("/")).toBe("");
	});
});

describe("WHITESPACE_RUN", () => {
	test("splits on any mix of spaces, tabs and line breaks", () => {
		expect("say  hello\tworld\nnow".split(WHITESPACE_RUN)).toEqual([
			"say",
			"hello",
			"world",
			"now",
		]);
	});
});

describe("clamp", () => {
	test("keeps a value inside the range and pulls outside values to the edge", () => {
		expect(clamp(5, 0, 10)).toBe(5);
		expect(clamp(-3, 0, 10)).toBe(0);
		expect(clamp(42, 0, 10)).toBe(10);
	});
});
