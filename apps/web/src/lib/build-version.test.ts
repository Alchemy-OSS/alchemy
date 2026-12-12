/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	CHUNK_RELOAD_KEY,
	CHUNK_RELOAD_WINDOW_MS,
	claimChunkReload,
	isChunkLoadError,
	isNewerBuild,
	parseDeployedVersion,
} from "./build-version";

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

describe("isChunkLoadError", () => {
	test("matches the errors browsers throw for files of an old build", () => {
		const chunk = new Error("Loading chunk 482 failed.");
		chunk.name = "ChunkLoadError";
		expect(isChunkLoadError(chunk)).toBe(true);
		expect(isChunkLoadError(new Error("Loading CSS chunk app-1 failed"))).toBe(
			true
		);
		expect(
			isChunkLoadError(
				new TypeError(
					"Failed to fetch dynamically imported module: https://x/_next/a.js"
				)
			)
		).toBe(true);
		expect(
			isChunkLoadError(new TypeError("Importing a module script failed."))
		).toBe(true);
		expect(isChunkLoadError("Failed to load chunk /_next/static/a.js")).toBe(
			true
		);
	});

	test("ignores ordinary errors and empty values", () => {
		expect(isChunkLoadError(new Error("Network request failed"))).toBe(false);
		expect(isChunkLoadError(new TypeError("x is undefined"))).toBe(false);
		expect(isChunkLoadError(null)).toBe(false);
		expect(isChunkLoadError(undefined)).toBe(false);
		expect(isChunkLoadError(42)).toBe(false);
	});
});

describe("parseDeployedVersion", () => {
	test("reads a non-empty version string", () => {
		expect(parseDeployedVersion({ version: "6c595c361121" })).toBe(
			"6c595c361121"
		);
	});

	test("rejects bodies without a usable version", () => {
		expect(parseDeployedVersion(null)).toBeNull();
		expect(parseDeployedVersion("6c595c36")).toBeNull();
		expect(parseDeployedVersion({})).toBeNull();
		expect(parseDeployedVersion({ version: "" })).toBeNull();
		expect(parseDeployedVersion({ version: 7 })).toBeNull();
	});
});

describe("isNewerBuild", () => {
	test("is true only when both ids are known and differ", () => {
		expect(isNewerBuild("aaa", "bbb")).toBe(true);
		expect(isNewerBuild("aaa", "aaa")).toBe(false);
		expect(isNewerBuild("aaa", null)).toBe(false);
		expect(isNewerBuild("", "bbb")).toBe(false);
	});
});

describe("claimChunkReload", () => {
	test("allows the first reload and records the time", () => {
		const storage = memoryStorage();
		expect(claimChunkReload(storage, 1000)).toBe(true);
		expect(storage.data.get(CHUNK_RELOAD_KEY)).toBe("1000");
	});

	test("refuses a second reload inside the window, so it cannot loop", () => {
		const storage = memoryStorage({ [CHUNK_RELOAD_KEY]: "1000" });
		expect(claimChunkReload(storage, 1000 + CHUNK_RELOAD_WINDOW_MS - 1)).toBe(
			false
		);
	});

	test("allows a new reload once the window has passed", () => {
		const storage = memoryStorage({ [CHUNK_RELOAD_KEY]: "1000" });
		expect(claimChunkReload(storage, 1000 + CHUNK_RELOAD_WINDOW_MS)).toBe(true);
	});

	test("treats a garbled stored value as no earlier reload", () => {
		const storage = memoryStorage({ [CHUNK_RELOAD_KEY]: "nope" });
		expect(claimChunkReload(storage, 5000)).toBe(true);
	});

	test("refuses when storage is missing or throws", () => {
		expect(claimChunkReload(null, 1000)).toBe(false);
		const throwing = {
			getItem: () => {
				throw new Error("blocked");
			},
			setItem: () => undefined,
		};
		expect(claimChunkReload(throwing, 1000)).toBe(false);
	});
});
