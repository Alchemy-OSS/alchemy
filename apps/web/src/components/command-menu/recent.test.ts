/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	loadRecent,
	parseRecent,
	pushRecent,
	RECENT_LIMIT,
	RECENT_STORAGE_KEY,
	saveRecent,
} from "./recent";

function memoryStorage(initial: Record<string, string> = {}) {
	const data = new Map(Object.entries(initial));
	return {
		data,
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => {
			data.set(key, value);
		},
	};
}

describe("pushRecent", () => {
	test("puts the newest first", () => {
		expect(pushRecent(["a", "b"], "c")).toEqual(["c", "a", "b"]);
	});

	test("moves an existing id to the front instead of repeating it", () => {
		expect(pushRecent(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
	});

	test("keeps only the last five", () => {
		let list: string[] = [];
		for (const id of ["1", "2", "3", "4", "5", "6", "7"]) {
			list = pushRecent(list, id);
		}
		expect(RECENT_LIMIT).toBe(5);
		expect(list).toEqual(["7", "6", "5", "4", "3"]);
	});
});

describe("parseRecent", () => {
	test("reads a stored list", () => {
		expect(parseRecent('["server:a","action:a:start"]')).toEqual([
			"server:a",
			"action:a:start",
		]);
	});

	test("malformed or foreign values read as empty", () => {
		expect(parseRecent(null)).toEqual([]);
		expect(parseRecent("")).toEqual([]);
		expect(parseRecent("not json")).toEqual([]);
		expect(parseRecent('{"a":1}')).toEqual([]);
		expect(parseRecent("42")).toEqual([]);
	});

	test("drops non-strings, empty strings, duplicates and extra entries", () => {
		expect(
			parseRecent(JSON.stringify(["a", 1, "", "a", "b", "c", "d", "e", "f"]))
		).toEqual(["a", "b", "c", "d", "e"]);
	});

	test("drops absurdly long ids", () => {
		expect(parseRecent(JSON.stringify(["x".repeat(500), "ok"]))).toEqual([
			"ok",
		]);
	});
});

describe("loadRecent and saveRecent", () => {
	test("round trip through storage under one key", () => {
		const storage = memoryStorage();
		saveRecent(["server:a", "server:b"], storage);
		expect([...storage.data.keys()]).toEqual([RECENT_STORAGE_KEY]);
		expect(loadRecent(storage)).toEqual(["server:a", "server:b"]);
	});

	test("never saves more than five", () => {
		const storage = memoryStorage();
		saveRecent(["1", "2", "3", "4", "5", "6"], storage);
		expect(loadRecent(storage)).toHaveLength(5);
	});

	test("missing or throwing storage is harmless", () => {
		expect(loadRecent(null)).toEqual([]);
		expect(() => saveRecent(["a"], null)).not.toThrow();
		const broken = {
			getItem: () => {
				throw new Error("blocked");
			},
			setItem: () => {
				throw new Error("quota");
			},
		};
		expect(loadRecent(broken)).toEqual([]);
		expect(() => saveRecent(["a"], broken)).not.toThrow();
	});
});
