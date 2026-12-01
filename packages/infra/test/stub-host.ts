import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "bun";

/**
 * Whether this machine behaves like the Linux VMs the scripts run on: bash
 * with POSIX paths, permission bits and atomic symlink swaps. Windows does
 * not (`bash` there is Git's MSYS or WSL's launcher, and files have no
 * permission bits), so tests that need it skip there and run on Linux.
 */
export const POSIX_HOST = process.platform !== "win32";

export const tempDir = (prefix: string): string =>
	mkdtempSync(join(tmpdir(), prefix));

/** Permission bits of a path, or null on Windows, which has none. */
export const permissionBits = (path: string): number | null =>
	POSIX_HOST ? statSync(path).mode % 0o1000 : null;

/** What {@link permissionBits} reports here for a path created with `mode`. */
export const expectedBits = (mode: number): number | null =>
	POSIX_HOST ? mode : null;

/** Non-empty lines of a file, or null when it does not exist. */
export const readLines = (path: string): string[] | null =>
	existsSync(path)
		? readFileSync(path, "utf8")
				.split("\n")
				.filter((line) => line.length > 0)
		: null;

/** A file's text, or "" when it was never written. */
export const readOrEmpty = (path: string): string =>
	existsSync(path) ? readFileSync(path, "utf8") : "";

export interface StubHost {
	/** A fresh folder for the test's own files. */
	readonly dir: string;
	/** Runs a bash script with only the stubs, /usr/bin and /bin on PATH. */
	readonly run: (
		script: string,
		env?: Record<string, string>
	) => { exitCode: number; stdout: string };
	/** Puts a fake command on PATH: a bash script with this body. */
	readonly stub: (name: string, body: string) => void;
}

/**
 * A throwaway host for the VM's shell scripts: commands such as docker, ip
 * and iptables are stubs that record what they were asked to do.
 */
export const stubHost = (prefix: string): StubHost => {
	const dir = tempDir(prefix);
	const bin = join(dir, "bin");
	mkdirSync(bin);
	return {
		dir,
		run(script, env = {}) {
			const file = join(dir, "script.sh");
			writeFileSync(file, script, { mode: 0o755 });
			const result = spawnSync(["bash", file], {
				env: { ...env, PATH: `${bin}:/usr/bin:/bin` },
				stdout: "pipe",
			});
			return { exitCode: result.exitCode, stdout: result.stdout.toString() };
		},
		stub(name, body) {
			writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
		},
	};
};

/** The docker stub both egress runs need: the game bridge is alchemy0. */
export const DOCKER_BRIDGE_STUB = `case "$1 $2" in
  "network inspect") case "$*" in *Options*) echo alchemy0 ;; esac ;;
esac
exit 0`;
