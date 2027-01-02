import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { ROOT } from "./test-suites";

/*
 * The browser's own calendar, clock and `<select>` list look nothing like the
 * panel. Dates and times use `DateTimePicker`, menus use `Select`, both from
 * packages/ui. Runs in the `scripts` lane, which covers every app.
 */
const NATIVE_DATE =
	/\btype=\{?\s*["'](?:date|datetime-local|month|time|week)["']/;
const NATIVE_SELECT = /<select[\s>]|createElement\(\s*["']select["']/;
const COMMENT = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm;

const isNative = (source: string): boolean => {
	const code = source.replace(COMMENT, "");
	return NATIVE_DATE.test(code) || NATIVE_SELECT.test(code);
};

const components = (): string[] => {
	const listed = spawnSync("git", ["ls-files", "--", "*.tsx"], {
		cwd: ROOT,
		encoding: "utf8",
	});
	if (listed.status !== 0) {
		throw new Error(`git ls-files failed: ${listed.stderr}`);
	}
	return listed.stdout.split("\n").filter(Boolean);
};

describe("native fields", () => {
	test("no component opens the browser's own calendar or menu", () => {
		const files = components();
		expect(files.length).toBeGreaterThan(500);
		expect(
			files.filter((file) => isNative(readFileSync(join(ROOT, file), "utf8")))
		).toEqual([]);
	});

	test("the check sees a native field and passes the shared ones", () => {
		for (const native of [
			'<Input type="datetime-local" />',
			'<input type={"date"} />',
			'<input\n\ttype="time"\n/>',
			'<select id="sort">',
			"<select\n\tid={id}\n>",
			'createElement("select")',
		]) {
			expect(isNative(native)).toBe(true);
		}
		for (const shared of [
			"<DateTimePicker onChange={onAt} value={at} />",
			"<Select value={sort}>",
			'<Input type="number" />',
			"/* not a <select> */",
		]) {
			expect(isNative(shared)).toBe(false);
		}
	});
});
