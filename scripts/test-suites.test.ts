import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
	discoverSuites,
	filtersCover,
	missedTestFiles,
	notRunReason,
	type QuickSuite,
	selectSuites,
	testFilesWithoutSuite,
	testFilters,
} from "./test-suites";

const roots: string[] = [];

/** A throwaway monorepo: `files` maps relative paths to their text. */
const repo = (files: Record<string, string>): string => {
	const root = mkdtempSync(join(tmpdir(), "test-suites-"));
	roots.push(root);
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
	}
	return root;
};

const pkg = (scripts: Record<string, string>): string =>
	JSON.stringify({ scripts });

afterAll(() => {
	for (const root of roots) {
		rmSync(root, { force: true, recursive: true });
	}
});

describe("discoverSuites", () => {
	test("packages first, then apps, by name, then the root scripts; no test script, no suite", () => {
		const root = repo({
			"apps/web/package.json": pkg({ test: "bun test src" }),
			"apps/zed/package.json": pkg({ build: "tsc" }),
			"package.json": pkg({ "test:scripts": "bun test ./scripts" }),
			"packages/auth/package.json": pkg({ test: "bun test" }),
			"packages/shared/package.json": pkg({ test: "bun test" }),
		});
		expect(discoverSuites(root)).toEqual([
			{
				args: ["run", "test"],
				dir: "packages/auth",
				name: "auth",
				script: "bun test",
			},
			{
				args: ["run", "test"],
				dir: "packages/shared",
				name: "shared",
				script: "bun test",
			},
			{
				args: ["run", "test"],
				dir: "apps/web",
				name: "web",
				script: "bun test src",
			},
			{
				args: ["run", "test:scripts"],
				dir: ".",
				name: "scripts",
				script: "bun test ./scripts",
			},
		]);
	});

	test("a repository without workspaces or scripts has no suites", () => {
		expect(discoverSuites(repo({ "package.json": "{}" }))).toEqual([]);
	});
});

describe("selectSuites", () => {
	const suites: QuickSuite[] = ["shared", "web", "server"].map((name) => ({
		args: [],
		dir: name,
		name,
		script: "bun test",
	}));

	test("--only keeps the named suites in run order", () => {
		expect(selectSuites(suites, "server, shared").map((s) => s.name)).toEqual([
			"shared",
			"server",
		]);
		expect(selectSuites(suites, undefined)).toHaveLength(3);
	});

	test("an unknown name is refused with the valid ones", () => {
		expect(() => selectSuites(suites, "web,nope")).toThrow(
			"unknown suite(s) nope; pick from shared, web, server"
		);
	});
});

describe("notRunReason", () => {
	test("the agent suite runs only on Linux and says why", () => {
		expect(notRunReason("agent", "linux")).toBeNull();
		expect(notRunReason("agent", "win32")).toStartWith("Linux only: ");
		expect(notRunReason("agent", "darwin")).toStartWith("Linux only: ");
		expect(notRunReason("web", "win32")).toBeNull();
	});
});

describe("testFilters", () => {
	test("reads path filters and skips flags with their values", () => {
		expect(testFilters("bun test")).toEqual([]);
		expect(testFilters("bun test --timeout 60000")).toEqual([]);
		expect(testFilters("SKIP_MONGO=1 bun test src --timeout 30000")).toEqual([
			"src",
		]);
		expect(testFilters("bun test ./scripts")).toEqual(["scripts"]);
		expect(testFilters("bun test src/lib src/app && echo done")).toEqual([
			"src/lib",
			"src/app",
		]);
	});

	test("a script without bun test has no filters", () => {
		expect(testFilters("vitest run")).toBeNull();
	});

	test("a file is covered when a filter is part of its path", () => {
		expect(filtersCover([], "anything.test.ts")).toBe(true);
		expect(filtersCover(["src/lib"], "src/lib/a.test.ts")).toBe(true);
		expect(filtersCover(["src/lib"], "src/components/b.test.ts")).toBe(false);
	});
});

describe("missedTestFiles", () => {
	test("lists the test files a package script never reaches", () => {
		const root = repo({
			"apps/web/node_modules/x/c.test.ts": "",
			"apps/web/package.json": pkg({ test: "bun test src/lib" }),
			"apps/web/src/components/b.test.tsx": "",
			"apps/web/src/lib/a.test.ts": "",
		});
		const [web] = discoverSuites(root);
		if (!web) {
			throw new Error("web suite missing");
		}
		expect(missedTestFiles(web, root)).toEqual([
			"apps/web/src/components/b.test.tsx",
		]);
	});

	test("the root suite owns only scripts/; a non-bun script misses everything", () => {
		const root = repo({
			"apps/cli/package.json": pkg({ test: "node --test" }),
			"apps/cli/x.test.ts": "",
			"package.json": pkg({ "test:scripts": "bun test ./scripts" }),
			"scripts/a.test.ts": "",
		});
		const suites = discoverSuites(root);
		expect(suites.map((suite) => missedTestFiles(suite, root))).toEqual([
			["apps/cli/x.test.ts"],
			[],
		]);
	});

	test("test files in a package without a test script are reported", () => {
		const root = repo({
			"packages/db/package.json": pkg({ build: "tsc" }),
			"packages/db/src/a.test.ts": "",
		});
		expect(testFilesWithoutSuite(root)).toEqual(["packages/db/src/a.test.ts"]);
	});
});

describe("this repository", () => {
	test("every unit test file is run by its package's test script", () => {
		const missed = discoverSuites().flatMap((suite) => missedTestFiles(suite));
		expect([...missed, ...testFilesWithoutSuite()]).toEqual([]);
	});
});
