import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
	HIDDEN_NAMES_STATE_FILE,
	hiddenNamesSince,
} from "../src/hidden-names-state";
import { tempDir } from "./helpers";

/** #89: since when the protected file names apply, as the hello reports it. */

let dir = "";
let cleanup: () => Promise<void> = async () => undefined;

beforeEach(async () => {
	({ cleanup, dir } = await tempDir());
});
afterEach(async () => {
	await cleanup();
});

describe("since when the protected names apply", () => {
	test("the time of the first start with the list, also after a restart", async () => {
		expect(await hiddenNamesSince(dir, ["api.cfg", "secrets"], 1000)).toBe(
			1000
		);
		expect(await hiddenNamesSince(dir, ["secrets", "api.cfg"], 2000)).toBe(
			1000
		);
	});

	test("starts again when the list changes or the state is unreadable", async () => {
		await hiddenNamesSince(dir, ["api.cfg"], 1000);
		expect(await hiddenNamesSince(dir, ["api.cfg", "x.key"], 2000)).toBe(2000);
		await writeFile(join(dir, HIDDEN_NAMES_STATE_FILE), "{");
		expect(await hiddenNamesSince(dir, ["api.cfg", "x.key"], 3000)).toBe(3000);
	});

	test("without a list there is none, and an earlier one is forgotten", async () => {
		await hiddenNamesSince(dir, ["api.cfg"], 1000);
		expect(await hiddenNamesSince(dir, [], 2000)).toBeNull();
		expect(await readdir(dir)).toEqual([]);
		expect(await hiddenNamesSince(dir, ["api.cfg"], 3000)).toBe(3000);
	});

	test("the names themselves are not stored", async () => {
		await hiddenNamesSince(dir, ["api.cfg"], 1000);
		expect(
			await readFile(join(dir, HIDDEN_NAMES_STATE_FILE), "utf8")
		).not.toContain("api.cfg");
	});

	test("still reported when it cannot be stored", async () => {
		expect(
			await hiddenNamesSince(join(dir, "missing"), ["api.cfg"], 1000)
		).toBe(1000);
	});
});
