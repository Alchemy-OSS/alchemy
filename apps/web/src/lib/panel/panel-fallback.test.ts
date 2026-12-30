import { describe, expect, test } from "bun:test";

import { ApiRequestError } from "@/lib/api-request";
import { newConsoleLines, untilRefused } from "./panel-fallback";

describe("untilRefused", () => {
	/** Reads `times` times; each read fails with the next of `errors`, if any. */
	async function readsOf(times: number, errors: (Error | null)[]) {
		let reads = 0;
		const read = untilRefused(() => {
			const error = errors[reads] ?? null;
			reads += 1;
			return error ? Promise.reject(error) : Promise.resolve();
		});
		for (let i = 0; i < times; i += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: one poll after another.
			await read();
		}
		return reads;
	}

	test("a network error, a 5xx or a 429 is tried again", async () => {
		const errors = [
			new ApiRequestError(0, "network_error", "Offline"),
			new ApiRequestError(502, "internal", "Bad gateway"),
			new ApiRequestError(429, "rate_limited", "Too many requests"),
			new Error("Unexpected end of JSON input"),
		];
		expect(await readsOf(6, errors)).toBe(6);
	});

	test("a refusal ends it", async () => {
		const refusal = new ApiRequestError(403, "forbidden", "No permission");
		expect(await readsOf(5, [null, refusal])).toBe(2);
	});
});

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
