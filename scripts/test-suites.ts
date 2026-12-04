/**
 * The unit suites of the monorepo, read from the package.json files: every
 * workspace package with a `test` script, plus the root `test:scripts`. In
 * the Mongo lanes a package's `test:mongo` script replaces its `test`.
 * Used by scripts/test-quick.ts and by its test, which checks that every
 * test file is picked up by its package's script.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const ROOT = join(import.meta.dir, "..");
const WORKSPACE_DIRS = ["packages", "apps"] as const;
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
const SKIPPED_DIRS = new Set([
	".next",
	".turbo",
	"coverage",
	"dist",
	"node_modules",
]);
/** `bun test` flags that take the next argument as their value. */
const FLAGS_WITH_VALUE = new Set([
	"--bail",
	"--coverage-dir",
	"--coverage-reporter",
	"--max-concurrency",
	"--preload",
	"--rerun-each",
	"--retry",
	"--seed",
	"--test-name-pattern",
	"--timeout",
	"-t",
]);
const BUN_TEST = /\bbun test\b([^&|;]*)/;
const WHITESPACE = /\s+/;
const DOT_SLASH = /^\.\//;

/** Suites that need Linux, with the reason the summary prints elsewhere. */
export const LINUX_ONLY: Readonly<Record<string, string>> = {
	agent:
		"the agent runs on Linux game VMs; its tests use tar, zip, python3, FIFOs, uids and POSIX signals",
};

/** The package script that runs a suite's Mongo-backed tests for real. */
export const MONGO_SCRIPT = "test:mongo";

export interface QuickSuite {
	/** Arguments after `bun`. */
	args: string[];
	/** Directory relative to the repository root ("." for the root). */
	dir: string;
	/** Runs `test:mongo`: its Mongo tests must run, none may skip. */
	mongo: boolean;
	name: string;
	/** The package.json script the suite runs. */
	script: string;
}

const readScripts = (dir: string): Record<string, string> => {
	const file = join(dir, "package.json");
	if (!existsSync(file)) {
		return {};
	}
	const parsed = JSON.parse(readFileSync(file, "utf8")) as {
		scripts?: Record<string, string>;
	};
	return parsed.scripts ?? {};
};

export interface DiscoverOptions {
	/** Run each package's `test:mongo` script instead of `test` where it has one. */
	mongo?: boolean;
}

/**
 * Every package with a `test` script (packages first, then apps, each
 * sorted by name), then the root `test:scripts`. With `mongo`, a package
 * that also has a `test:mongo` script runs that one instead.
 */
export const discoverSuites = (
	root: string = ROOT,
	options: DiscoverOptions = {}
): QuickSuite[] => {
	const suites: QuickSuite[] = [];
	for (const group of WORKSPACE_DIRS) {
		const groupDir = join(root, group);
		if (!existsSync(groupDir)) {
			continue;
		}
		const names = readdirSync(groupDir, { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name)
			.sort();
		for (const name of names) {
			const scripts = readScripts(join(groupDir, name));
			const mongoScript = options.mongo ? scripts[MONGO_SCRIPT] : undefined;
			const script = mongoScript ?? scripts.test;
			if (script) {
				suites.push({
					args: ["run", mongoScript ? MONGO_SCRIPT : "test"],
					dir: `${group}/${name}`,
					mongo: mongoScript !== undefined,
					name,
					script,
				});
			}
		}
	}
	const scripts = readScripts(root)["test:scripts"];
	if (scripts) {
		suites.push({
			args: ["run", "test:scripts"],
			dir: ".",
			mongo: false,
			name: "scripts",
			script: scripts,
		});
	}
	return suites;
};

/** Suites named by `--only a,b` (all without it); unknown names throw. */
export const selectSuites = (
	suites: readonly QuickSuite[],
	only: string | undefined
): QuickSuite[] => {
	if (!only) {
		return [...suites];
	}
	const names = only
		.split(",")
		.map((name) => name.trim())
		.filter(Boolean);
	const unknown = names.filter((name) => !suites.some((s) => s.name === name));
	if (unknown.length > 0) {
		throw new Error(
			`unknown suite(s) ${unknown.join(", ")}; pick from ${suites.map((s) => s.name).join(", ")}`
		);
	}
	return suites.filter((suite) => names.includes(suite.name));
};

/** Why a suite cannot run on `platform`, or null when it can. */
export const notRunReason = (
	name: string,
	platform: NodeJS.Platform
): string | null => {
	const reason = LINUX_ONLY[name];
	return reason && platform !== "linux" ? `Linux only: ${reason}` : null;
};

/**
 * The path filters of the `bun test` command in a script: [] when it runs
 * every test file, null when the script runs no `bun test`.
 */
export const testFilters = (script: string): string[] | null => {
	const match = BUN_TEST.exec(script);
	if (!match) {
		return null;
	}
	const filters: string[] = [];
	const words = (match[1] ?? "").trim().split(WHITESPACE).filter(Boolean);
	for (let index = 0; index < words.length; index += 1) {
		const word = words[index] ?? "";
		if (word.startsWith("-")) {
			if (FLAGS_WITH_VALUE.has(word)) {
				index += 1;
			}
			continue;
		}
		filters.push(word.replace(DOT_SLASH, ""));
	}
	return filters;
};

/** Whether `bun test` with these filters runs the file (path relative, with "/"). */
export const filtersCover = (
	filters: readonly string[],
	file: string
): boolean =>
	filters.length === 0 || filters.some((filter) => file.includes(filter));

const walkTests = (dir: string): string[] => {
	if (!existsSync(dir)) {
		return [];
	}
	const files: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (SKIPPED_DIRS.has(entry.name)) {
			continue;
		}
		const path = join(dir, entry.name);
		if (entry.isDirectory()) {
			files.push(...walkTests(path));
		} else if (entry.isFile() && TEST_FILE.test(entry.name)) {
			files.push(path);
		}
	}
	return files;
};

/**
 * Test files a suite's script never runs, relative to the repository root.
 * The root suite only owns `scripts/`; a package owns its whole folder.
 */
export const missedTestFiles = (
	suite: QuickSuite,
	root: string = ROOT
): string[] => {
	const filters = testFilters(suite.script);
	const base = join(root, suite.dir);
	const owned = suite.dir === "." ? join(root, "scripts") : base;
	return walkTests(owned)
		.map((file) => relative(base, file).split(sep).join("/"))
		.filter((file) => filters === null || !filtersCover(filters, file))
		.map((file) => (suite.dir === "." ? file : `${suite.dir}/${file}`))
		.sort();
};

/** Test files in workspace packages that have no `test` script at all. */
export const testFilesWithoutSuite = (root: string = ROOT): string[] => {
	const files: string[] = [];
	for (const group of WORKSPACE_DIRS) {
		const groupDir = join(root, group);
		if (!existsSync(groupDir)) {
			continue;
		}
		for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
			const dir = join(groupDir, entry.name);
			if (entry.isDirectory() && !readScripts(dir).test) {
				files.push(
					...walkTests(dir).map((file) =>
						relative(root, file).split(sep).join("/")
					)
				);
			}
		}
	}
	return files.sort();
};
