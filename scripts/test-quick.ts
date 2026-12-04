/**
 * Runs the package unit suites one after another, then one summary line per
 * package. Two lanes share this runner:
 *
 *   bun run test:quick                   quick lane: every suite, Mongo tests skipped
 *   bun run test                         the gate: every suite, Mongo suites in full
 *   bun run test:mongo                   the Mongo suites only (server, e2e)
 *   ... --only web,sdk                   a subset (names as in the summary)
 *   ... --verbose                        stream each suite's output
 *
 * The suites are the workspace packages with a `test` script plus the root
 * `test:scripts` (scripts/test-suites.ts). The quick lane needs no MongoDB,
 * Docker or browser: it runs with SKIP_MONGO=1, so Mongo-backed tests report
 * as skipped. With `--mongo` (the gate) a package with a `test:mongo` script
 * runs that script with REQUIRE_MONGO=1 instead, and the suite fails unless
 * it ends with 0 skipped tests and never logs "MongoDB unavailable".
 * TEST_MONGO_URL (a running MongoDB) is passed through; without it the
 * suites start their own mongod. Linux-only suites run only on Linux;
 * elsewhere the summary lists them as "not run" with the reason, so nothing
 * is dropped silently.
 *
 * Logs: coverage/quick/<suite>.log at the repository root (git-ignored).
 * Exit 1 when a suite fails.
 */
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { join } from "node:path";

import {
	discoverSuites,
	notRunReason,
	type QuickSuite,
	ROOT,
	selectSuites,
} from "./test-suites";

const LOG_DIR = join(ROOT, "coverage", "quick");
const LOG_TAIL_CHARS = 3000;

export interface SuiteCounts {
	fail: number;
	files: number;
	pass: number;
	skip: number;
	todo: number;
}

export type SuiteResult =
	| {
			counts: SuiteCounts | null;
			exitCode: number;
			name: string;
			/** Why a Mongo suite failed despite its exit code (`mongoLaneProblem`). */
			problem?: string;
			seconds: number;
			status: "failed" | "passed";
	  }
	| { name: string; reason: string; status: "not run" };

/** What a Mongo suite logs when it skipped its integration tests. */
const MONGO_UNAVAILABLE = "MongoDB unavailable";

const COUNT_LINE = /^\s*(\d+) (pass|fail|skip|todo)\s*$/gm;
const RAN_LINE = /^Ran \d+ tests? across (\d+) files?\./m;

/** The counts of `bun test`'s closing summary, or null when there is none. */
export const parseCounts = (output: string): SuiteCounts | null => {
	const ran = RAN_LINE.exec(output);
	if (!ran) {
		return null;
	}
	const counts: SuiteCounts = {
		fail: 0,
		files: Number(ran[1]),
		pass: 0,
		skip: 0,
		todo: 0,
	};
	for (const match of output.matchAll(COUNT_LINE)) {
		counts[match[2] as "fail" | "pass" | "skip" | "todo"] = Number(match[1]);
	}
	return counts;
};

const FAIL_LINE = /^\(fail\) (.+?)(?: \[[\d.]+m?s\])?\s*$/gm;

/**
 * Every failed test of a run, once each and in order (bun prints a failed
 * test again in its closing list), so a red suite names all its failures
 * however long its log is.
 */
export const failedTests = (output: string): string[] => [
	...new Set([...output.matchAll(FAIL_LINE)].map((match) => match[1] ?? "")),
];

/**
 * Why a Mongo suite's run does not count even if it passed: a skipped test
 * or a "MongoDB unavailable" line means Mongo-backed tests did not run.
 */
export const mongoLaneProblem = (
	output: string,
	counts: SuiteCounts | null
): string | null => {
	if (output.includes(MONGO_UNAVAILABLE)) {
		return `logged "${MONGO_UNAVAILABLE}"`;
	}
	if (counts && counts.skip > 0) {
		return `${counts.skip} skipped (a Mongo suite must skip nothing)`;
	}
	return null;
};

/**
 * A suite passes only with exit 0 and a summary without failures; a Mongo
 * suite also needs `mongoLaneProblem` to find nothing.
 */
export const suiteStatus = (
	exitCode: number,
	counts: SuiteCounts | null,
	problem: string | null = null
): "failed" | "passed" =>
	exitCode === 0 && counts !== null && counts.fail === 0 && problem === null
		? "passed"
		: "failed";

/** The child env of the quick lane: Mongo tests skip and never start mongod. */
export const quickEnv = (
	env: NodeJS.ProcessEnv
): Record<string, string | undefined> => {
	const { REQUIRE_MONGO: _required, ...rest } = env;
	return { ...rest, SKIP_MONGO: "1" };
};

/** The child env of a Mongo suite: Mongo tests must run, never skip. */
export const mongoEnv = (
	env: NodeJS.ProcessEnv
): Record<string, string | undefined> => {
	const { SKIP_MONGO: _skipped, ...rest } = env;
	return { ...rest, REQUIRE_MONGO: "1" };
};

const describeCounts = (counts: SuiteCounts): string =>
	[
		`${counts.pass} pass`,
		`${counts.fail} fail`,
		`${counts.skip} skip`,
		...(counts.todo > 0 ? [`${counts.todo} todo`] : []),
	].join(", ");

/** One summary line per suite, then the totals. */
export const formatSummary = (results: readonly SuiteResult[]): string => {
	const width = Math.max(5, ...results.map((result) => result.name.length));
	const lines = results.map((result) => {
		const name = result.name.padEnd(width);
		if (result.status === "not run") {
			return `${name}  not run  ${result.reason}`;
		}
		const counted = result.counts
			? `${describeCounts(result.counts)} in ${result.counts.files} files`
			: `no bun test summary (exit ${result.exitCode})`;
		const detail = result.problem ? `${counted}; ${result.problem}` : counted;
		return `${name}  ${result.status.padEnd(7)}  ${detail}, ${result.seconds.toFixed(1)}s`;
	});
	const ran = results.filter((result) => result.status !== "not run");
	const failed = ran.filter((result) => result.status === "failed");
	const notRun = results.filter((result) => result.status === "not run");
	const failedNames =
		failed.length > 0 ? ` (${failed.map((r) => r.name).join(", ")})` : "";
	const notRunNames =
		notRun.length > 0
			? `; not run here: ${notRun.map((r) => r.name).join(", ")}`
			: "";
	lines.push(
		`${ran.length} suite(s) run, ${failed.length} failed${failedNames}${notRunNames}`
	);
	return lines.join("\n");
};

const runSuite = (
	suite: QuickSuite,
	verbose: boolean
): Promise<{ exitCode: number; output: string }> => {
	const log = createWriteStream(join(LOG_DIR, `${suite.name}.log`));
	const chunks: string[] = [];
	const child = spawn(process.execPath, suite.args, {
		cwd: join(ROOT, suite.dir),
		env: suite.mongo ? mongoEnv(process.env) : quickEnv(process.env),
		stdio: ["ignore", "pipe", "pipe"],
	});
	const collect = (chunk: Buffer) => {
		const text = chunk.toString("utf8");
		chunks.push(text);
		log.write(text);
		if (verbose) {
			process.stdout.write(text);
		}
	};
	child.stdout.on("data", collect);
	child.stderr.on("data", collect);
	return new Promise((resolve) => {
		const finish = (exitCode: number) =>
			log.end(() => resolve({ exitCode, output: chunks.join("") }));
		child.once("error", () => finish(1));
		child.once("close", (code) => finish(code ?? 1));
	});
};

const argValue = (
	args: readonly string[],
	name: string
): string | undefined => {
	const index = args.indexOf(name);
	return index === -1 ? undefined : args[index + 1];
};

async function main(): Promise<number> {
	const args = process.argv.slice(2);
	const verbose = args.includes("--verbose");
	const mongo = args.includes("--mongo");
	const tag = mongo ? "[gate]" : "[quick]";
	const suites = selectSuites(
		discoverSuites(undefined, { mongo }),
		argValue(args, "--only")
	);
	mkdirSync(LOG_DIR, { recursive: true });
	const results: SuiteResult[] = [];
	for (const suite of suites) {
		const reason = notRunReason(suite.name, process.platform);
		if (reason) {
			results.push({ name: suite.name, reason, status: "not run" });
			process.stdout.write(`${tag} ${suite.name}: not run (${reason})\n`);
			continue;
		}
		process.stdout.write(`${tag} ${suite.name}: ${suite.script}\n`);
		const started = performance.now();
		// biome-ignore lint/performance/noAwaitInLoops: one suite at a time on purpose, so suites never compete for the machine.
		const { exitCode, output } = await runSuite(suite, verbose);
		const seconds = (performance.now() - started) / 1000;
		const counts = parseCounts(output);
		const problem = suite.mongo ? mongoLaneProblem(output, counts) : null;
		const status = suiteStatus(exitCode, counts, problem);
		results.push({
			counts,
			exitCode,
			name: suite.name,
			...(problem ? { problem } : {}),
			seconds,
			status,
		});
		if (status === "failed" && !verbose) {
			process.stderr.write(
				`${tag} ${suite.name} FAILED; tail of coverage/quick/${suite.name}.log:\n${output.slice(-LOG_TAIL_CHARS)}\n`
			);
		}
		const failed = failedTests(output);
		if (failed.length > 0) {
			process.stderr.write(
				`${tag} ${suite.name}: ${failed.length} failed test(s):\n${failed.map((name) => `  - ${name}`).join("\n")}\n`
			);
		}
	}
	process.stdout.write(`\n${formatSummary(results)}\n`);
	return results.some((result) => result.status === "failed") ? 1 : 0;
}

if (import.meta.main) {
	process.exitCode = await main();
}
