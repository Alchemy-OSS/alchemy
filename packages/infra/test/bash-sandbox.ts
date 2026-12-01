/**
 * Runs generated shell snippets under bash with stub commands in a temp
 * folder: no root, no network, nothing outside the folder is touched. The
 * stubs log their arguments to `calls`, one line per call.
 */
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

import { spawnSync, which } from "bun";
import { SHELL_HELPERS } from "../src/boot-shell";

/** bash from the host PATH (Git's bash on Windows), by absolute path. */
export const BASH = which("bash") ?? "bash";

export interface BashRun {
	/** The stubs' log lines, in call order. */
	readonly calls: string[];
	readonly exitCode: number;
	readonly stdout: string;
}

export interface BashSandbox {
	readonly calls: string;
	readonly dir: string;
	/** Run `script` after `set -uo pipefail` and the shared shell helpers. */
	readonly run: (script: string) => BashRun;
	/** Write `bin/<name>`, a bash script with `body`, ahead of the real tools on PATH. */
	readonly stub: (name: string, body: string) => void;
}

export const bashSandbox = (): BashSandbox => {
	const dir = mkdtempSync(join(tmpdir(), "alchemy-bash-sandbox-"));
	const bin = join(dir, "bin");
	mkdirSync(bin);
	const calls = join(dir, "calls");
	const stub = (name: string, body: string) =>
		writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
	const run = (script: string): BashRun => {
		const result = spawnSync(
			[BASH, "-c", `set -uo pipefail\n${SHELL_HELPERS}\n${script}`],
			{
				env: { PATH: [bin, dirname(BASH), "/usr/bin", "/bin"].join(delimiter) },
				stderr: "pipe",
				stdout: "pipe",
			}
		);
		return {
			calls: existsSync(calls)
				? readFileSync(calls, "utf8").trim().split("\n")
				: [],
			exitCode: result.exitCode,
			stdout: result.stdout.toString(),
		};
	};
	return { calls, dir, run, stub };
};

/** `path` with forward slashes, safe unquoted in bash on Windows too. */
export const shellPath = (path: string): string => path.replaceAll("\\", "/");
