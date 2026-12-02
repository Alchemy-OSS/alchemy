import { describe, expect, test } from "bun:test";

import {
	formatSummary,
	parseCounts,
	quickEnv,
	type SuiteResult,
	suiteStatus,
} from "./test-quick";

const BUN_SUMMARY = [
	"(fail) a > b [1.00ms]",
	"",
	" 573 pass",
	" 364 skip",
	" 1 fail",
	" 9742 expect() calls",
	"Ran 938 tests across 58 files. [16.48s]",
].join("\n");

describe("parseCounts", () => {
	test("reads bun test's closing summary", () => {
		expect(parseCounts(BUN_SUMMARY)).toEqual({
			fail: 1,
			files: 58,
			pass: 573,
			skip: 364,
			todo: 0,
		});
	});

	test("counts bun leaves out are zero", () => {
		expect(
			parseCounts(" 3 pass\n 2 todo\nRan 5 tests across 1 file. [5ms]")
		).toEqual({ fail: 0, files: 1, pass: 3, skip: 0, todo: 2 });
	});

	test("no summary (a crash before the end) gives null", () => {
		expect(parseCounts("error: Cannot find module 'x'\n")).toBeNull();
	});
});

describe("suiteStatus", () => {
	const clean = { fail: 0, files: 1, pass: 1, skip: 0, todo: 0 };

	test("passes only on exit 0 with a summary and no failures", () => {
		expect(suiteStatus(0, clean)).toBe("passed");
		expect(suiteStatus(1, clean)).toBe("failed");
		expect(suiteStatus(0, null)).toBe("failed");
		expect(suiteStatus(0, { ...clean, fail: 1 })).toBe("failed");
	});
});

describe("quickEnv", () => {
	test("skips Mongo tests and drops REQUIRE_MONGO, keeping the rest", () => {
		expect(quickEnv({ PATH: "/bin", REQUIRE_MONGO: "1", TZ: "UTC" })).toEqual({
			PATH: "/bin",
			SKIP_MONGO: "1",
			TZ: "UTC",
		});
	});
});

describe("formatSummary", () => {
	const results: SuiteResult[] = [
		{
			counts: { fail: 0, files: 21, pass: 563, skip: 0, todo: 0 },
			exitCode: 0,
			name: "shared",
			seconds: 0.84,
			status: "passed",
		},
		{
			counts: null,
			exitCode: 1,
			name: "server",
			seconds: 2,
			status: "failed",
		},
		{ name: "agent", reason: "Linux only: needs tar", status: "not run" },
	];

	test("one line per suite and a total naming failed and not-run suites", () => {
		expect(formatSummary(results).split("\n")).toEqual([
			"shared  passed   563 pass, 0 fail, 0 skip in 21 files, 0.8s",
			"server  failed   no bun test summary (exit 1), 2.0s",
			"agent   not run  Linux only: needs tar",
			"2 suite(s) run, 1 failed (server); not run here: agent",
		]);
	});

	test("an all-green run says so", () => {
		const [shared] = results;
		if (!shared) {
			throw new Error("fixture missing");
		}
		expect(formatSummary([shared]).split("\n").at(-1)).toBe(
			"1 suite(s) run, 0 failed"
		);
	});
});
