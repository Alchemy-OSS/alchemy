/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	createStarLoader,
	formatStarCount,
	GITHUB_STARS_RETRY_MS,
	parseStarCount,
} from "./github";

describe("createStarLoader", () => {
	test("returns the count GitHub gave", async () => {
		const load = createStarLoader(async () => 42);
		expect(await load()).toBe(42);
	});
	test("throws without a count, so a cache keeps what it had", async () => {
		const load = createStarLoader(async () => null);
		await expect(load()).rejects.toThrow("no answer");
	});
	test("waits after a failure, then asks again", async () => {
		let clock = 1000;
		let calls = 0;
		let answer: number | null = null;
		const load = createStarLoader(
			() => {
				calls += 1;
				return Promise.resolve(answer);
			},
			() => clock
		);
		await expect(load()).rejects.toThrow("no answer");
		answer = 7;
		clock += GITHUB_STARS_RETRY_MS - 1;
		await expect(load()).rejects.toThrow("waiting");
		expect(calls).toBe(1);
		clock += 1;
		expect(await load()).toBe(7);
		expect(calls).toBe(2);
	});
});

describe("formatStarCount", () => {
	test("small counts stay exact", () => {
		expect(formatStarCount(0)).toBe("0");
		expect(formatStarCount(7)).toBe("7");
		expect(formatStarCount(999)).toBe("999");
	});
	test("thousands get one decimal and never round up", () => {
		expect(formatStarCount(1000)).toBe("1k");
		expect(formatStarCount(1234)).toBe("1.2k");
		expect(formatStarCount(1999)).toBe("1.9k");
		expect(formatStarCount(12_480)).toBe("12.4k");
		expect(formatStarCount(99_999)).toBe("99.9k");
	});
	test("large counts drop the decimal", () => {
		expect(formatStarCount(128_500)).toBe("128k");
		expect(formatStarCount(999_999)).toBe("999k");
		expect(formatStarCount(1_250_000)).toBe("1.2m");
	});
});

describe("parseStarCount", () => {
	test("reads the count of a repository response", () => {
		expect(parseStarCount({ name: "alchemy", stargazers_count: 42 })).toBe(42);
		expect(parseStarCount({ stargazers_count: 0 })).toBe(0);
	});
	test("anything else is null", () => {
		expect(parseStarCount(null)).toBeNull();
		expect(parseStarCount("42")).toBeNull();
		expect(parseStarCount({ message: "API rate limit exceeded" })).toBeNull();
		expect(parseStarCount({ stargazers_count: "42" })).toBeNull();
		expect(parseStarCount({ stargazers_count: -1 })).toBeNull();
		expect(parseStarCount({ stargazers_count: 1.5 })).toBeNull();
	});
});
