/**
 * File length rule: a source file must stay under 500 lines.
 *
 * Files that were already longer when the rule came in are listed in
 * `scripts/file-lines-baseline.json` with their line count at that time. They
 * may shrink but never grow, and a file leaves the list once it is split.
 *
 * Usage:
 *   bun scripts/check-file-lines.ts --staged   files staged for commit (the pre-commit hook)
 *   bun scripts/check-file-lines.ts            every tracked file
 *   bun scripts/check-file-lines.ts --update   lower the baseline after a split (never raises it)
 *   bun scripts/check-file-lines.ts --reset    rebuild the baseline from scratch (only when merging
 *                                              a branch that predates the rule)
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MAX_LINES = 500;
export const ROOT = join(import.meta.dir, "..");
export const BASELINE_PATH = join(ROOT, "scripts/file-lines-baseline.json");

const CHECKED_EXTENSIONS = [
	".ts",
	".tsx",
	".mts",
	".cts",
	".js",
	".jsx",
	".mjs",
	".cjs",
	".css",
	".scss",
];

/** Vendored or generated paths that the rule does not cover. */
const EXCLUDED_PREFIXES = [".agents/", ".claude/", "patches/", "node_modules/"];
const EXCLUDED_SUFFIXES = [".d.ts", ".generated.ts"];
/**
 * Output of a generator (`bun run generate`), such as the SDK types and the
 * MCP tool table. Nobody edits these by hand; they grow with the route table,
 * and Biome skips them too.
 */
const EXCLUDED_SEGMENTS = ["/generated/"];

export type Baseline = Record<string, number>;

export interface Problem {
	allowed: number | null;
	lines: number;
	path: string;
}

export function isChecked(path: string): boolean {
	if (EXCLUDED_PREFIXES.some((prefix) => path.startsWith(prefix))) {
		return false;
	}
	if (EXCLUDED_SUFFIXES.some((suffix) => path.endsWith(suffix))) {
		return false;
	}
	if (EXCLUDED_SEGMENTS.some((segment) => path.includes(segment))) {
		return false;
	}
	return CHECKED_EXTENSIONS.some((ext) => path.endsWith(ext));
}

export function countLines(text: string): number {
	if (text.length === 0) {
		return 0;
	}
	const newlines = text.split("\n").length - 1;
	return text.endsWith("\n") ? newlines : newlines + 1;
}

/** A file passes when it is under the limit, or no longer than its baseline count. */
export function findProblems(
	counts: Map<string, number>,
	baseline: Baseline
): Problem[] {
	const problems: Problem[] = [];
	for (const [path, lines] of counts) {
		if (lines < MAX_LINES) {
			continue;
		}
		const allowed = baseline[path] ?? null;
		if (allowed === null || lines > allowed) {
			problems.push({ allowed, lines, path });
		}
	}
	return problems.sort((a, b) => a.path.localeCompare(b.path));
}

/** Lowers counts and drops split files. Never adds a file or raises a count. */
export function tightenBaseline(
	counts: Map<string, number>,
	baseline: Baseline
): Baseline {
	const next: Baseline = {};
	for (const path of Object.keys(baseline).sort()) {
		const lines = counts.get(path);
		if (lines === undefined || lines < MAX_LINES) {
			continue;
		}
		next[path] = Math.min(lines, baseline[path] as number);
	}
	return next;
}

export function formatProblems(problems: Problem[]): string {
	const rows = problems.map((p) =>
		p.allowed === null
			? `  ${p.path}: ${p.lines} lines`
			: `  ${p.path}: ${p.lines} lines, was ${p.allowed} when the rule came in and may not grow`
	);
	return [
		`Files must stay under ${MAX_LINES} lines. Split these into smaller modules:`,
		...rows,
	].join("\n");
}

function git(args: string[]): string {
	const result = spawnSync("git", args, {
		cwd: ROOT,
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
	});
	if (result.status !== 0) {
		throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
	}
	return result.stdout;
}

function splitZ(output: string): string[] {
	return output.split("\0").filter((path) => path.length > 0);
}

function stagedCounts(): Map<string, number> {
	const counts = new Map<string, number>();
	const paths = splitZ(
		git(["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"])
	);
	for (const path of paths.filter(isChecked)) {
		counts.set(path, countLines(git(["show", `:${path}`])));
	}
	return counts;
}

function trackedCounts(): Map<string, number> {
	const counts = new Map<string, number>();
	for (const path of splitZ(git(["ls-files", "-z"])).filter(isChecked)) {
		try {
			counts.set(path, countLines(readFileSync(join(ROOT, path), "utf8")));
		} catch {
			// Deleted in the working tree but not yet staged.
		}
	}
	return counts;
}

export function readBaseline(): Baseline {
	if (!existsSync(BASELINE_PATH)) {
		return {};
	}
	return JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as Baseline;
}

/** Writes the baseline in the formatter's JSON style (two spaces), so lint stays clean. */
function writeBaseline(next: Baseline): void {
	writeFileSync(BASELINE_PATH, `${JSON.stringify(next, null, 2)}\n`);
}

function main(): number {
	const args = new Set(process.argv.slice(2));
	const baseline = readBaseline();

	if (args.has("--reset")) {
		// Only for bringing the rule onto a branch that predates it.
		const next: Baseline = {};
		for (const [path, lines] of [...trackedCounts()].sort()) {
			if (lines >= MAX_LINES) {
				next[path] = lines;
			}
		}
		writeBaseline(next);
		console.log(`Baseline reset:${Object.keys(next).length} files.`);
		return 0;
	}

	if (args.has("--update")) {
		const next = tightenBaseline(trackedCounts(), baseline);
		writeBaseline(next);
		const removed = Object.keys(baseline).length - Object.keys(next).length;
		console.log(
			`Baseline updated: ${Object.keys(next).length} files left, ${removed} removed.`
		);
		return 0;
	}

	const counts = args.has("--staged") ? stagedCounts() : trackedCounts();
	const problems = findProblems(counts, baseline);
	if (problems.length > 0) {
		console.error(formatProblems(problems));
		return 1;
	}

	const shrunk = [...counts].filter(
		([path, lines]) => baseline[path] !== undefined && lines < MAX_LINES
	);
	if (shrunk.length > 0) {
		console.log(
			`Now under ${MAX_LINES} lines: ${shrunk.map(([path]) => path).join(", ")}. Run \`bun run lines:update\` to drop them from the baseline.`
		);
	}
	return 0;
}

if (import.meta.main) {
	process.exit(main());
}
