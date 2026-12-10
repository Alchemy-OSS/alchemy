import { describe, expect, test } from "bun:test";

import {
	countLines,
	findProblems,
	formatProblems,
	isChecked,
	MAX_LINES,
	readBaseline,
	tightenBaseline,
} from "./check-file-lines";

const lines = (n: number) => "x\n".repeat(n);

describe("countLines", () => {
	test("counts a last line without a newline", () => {
		expect(countLines("")).toBe(0);
		expect(countLines("a")).toBe(1);
		expect(countLines("a\nb")).toBe(2);
		expect(countLines("a\nb\n")).toBe(2);
		expect(countLines("a\r\nb\r\n")).toBe(2);
	});
});

describe("isChecked", () => {
	test("covers source and style files", () => {
		expect(isChecked("apps/web/src/a.tsx")).toBe(true);
		expect(isChecked("apps/server/src/a.ts")).toBe(true);
		expect(isChecked("apps/web/anatomy/kit/iso-kit.mjs")).toBe(true);
		expect(isChecked("apps/web/src/app/globals.css")).toBe(true);
	});

	test("skips docs, data, declarations and vendored folders", () => {
		expect(isChecked("docs/testing.md")).toBe(false);
		expect(isChecked("apps/fumadocs/content/docs/a.mdx")).toBe(false);
		expect(isChecked("bun.lock")).toBe(false);
		expect(isChecked("apps/web/next-env.d.ts")).toBe(false);
		expect(isChecked(".agents/skills/x/index.ts")).toBe(false);
		expect(isChecked("patches/alchemy.patch")).toBe(false);
	});

	test("skips generator output but not the generators", () => {
		expect(isChecked("packages/sdk/src/generated/api.ts")).toBe(false);
		expect(isChecked("packages/mcp/src/generated/tools.ts")).toBe(false);
		expect(
			isChecked("apps/web/src/components/anatomy/figures.generated.ts")
		).toBe(false);
		expect(isChecked("packages/mcp/scripts/generate-tools.ts")).toBe(true);
		expect(isChecked("packages/mcp/test/generated.test.ts")).toBe(true);
	});
});

describe("findProblems", () => {
	test("refuses a new file at the limit and passes one just under it", () => {
		const counts = new Map([
			["a.ts", countLines(lines(MAX_LINES - 1))],
			["b.ts", countLines(lines(MAX_LINES))],
		]);
		expect(findProblems(counts, {})).toEqual([
			{ allowed: null, lines: MAX_LINES, path: "b.ts" },
		]);
	});

	test("lets a baseline file shrink or stay, but not grow", () => {
		const baseline = { "big.ts": 800 };
		expect(findProblems(new Map([["big.ts", 800]]), baseline)).toEqual([]);
		expect(findProblems(new Map([["big.ts", 700]]), baseline)).toEqual([]);
		expect(findProblems(new Map([["big.ts", 801]]), baseline)).toEqual([
			{ allowed: 800, lines: 801, path: "big.ts" },
		]);
	});

	test("names every refused file in the message", () => {
		const text = formatProblems([
			{ allowed: null, lines: 612, path: "new.ts" },
			{ allowed: 800, lines: 801, path: "big.ts" },
		]);
		expect(text).toContain("new.ts: 612 lines");
		expect(text).toContain("big.ts: 801 lines, was 800");
	});
});

describe("tightenBaseline", () => {
	test("lowers counts, drops split or deleted files, and adds nothing", () => {
		const baseline = {
			"deleted.ts": 600,
			"grew.ts": 600,
			"shrunk.ts": 900,
			"split.ts": 700,
		};
		const counts = new Map([
			["grew.ts", 650],
			["new.ts", 999],
			["shrunk.ts", 850],
			["split.ts", 120],
		]);
		expect(tightenBaseline(counts, baseline)).toEqual({
			"grew.ts": 600,
			"shrunk.ts": 850,
		});
	});
});

describe("baseline file", () => {
	test("lists only files that are over the limit", () => {
		for (const [path, count] of Object.entries(readBaseline())) {
			expect(isChecked(path)).toBe(true);
			expect(count).toBeGreaterThanOrEqual(MAX_LINES);
		}
	});
});
