/**
 * The one way the Docker database driver runs a program: an argument array
 * (never a shell), optional standard input from text or a host file, optional
 * standard output into a host file, and a hard timeout.
 */

export interface DatabaseCommandOptions {
	/** Text sent on standard input. */
	stdin?: string;
	/** Host file sent on standard input. */
	stdinFile?: string;
	/** Host file that receives standard output. */
	stdoutFile?: string;
	timeoutMs?: number;
}

export interface DatabaseCommandResult {
	code: number;
	stderr: string;
	stdout: string;
}

/** Runs a command without a shell. Injected in tests. */
export type DatabaseCommandRunner = (
	args: string[],
	options?: DatabaseCommandOptions
) => Promise<DatabaseCommandResult>;

export const DEFAULT_TIMEOUT_MS = 120_000;
/** Docker's answer when the container or network asked for does not exist. */
export const NO_SUCH = /No such (container|object)/i;

/** Run a command (argument array, no shell), feeding and collecting files. */
export const runDatabaseCommand: DatabaseCommandRunner = async (
	args,
	options = {}
) => {
	let stdin: "ignore" | Buffer | ReturnType<typeof Bun.file> = "ignore";
	if (options.stdin !== undefined) {
		stdin = Buffer.from(options.stdin, "utf8");
	} else if (options.stdinFile) {
		stdin = Bun.file(options.stdinFile);
	}
	const proc = Bun.spawn(args, {
		stderr: "pipe",
		stdin,
		stdout: options.stdoutFile ? Bun.file(options.stdoutFile) : "pipe",
	});
	const timer = setTimeout(
		() => proc.kill("SIGKILL"),
		options.timeoutMs ?? DEFAULT_TIMEOUT_MS
	);
	try {
		const [stdout, stderr, code] = await Promise.all([
			proc.stdout instanceof ReadableStream
				? new Response(proc.stdout).text()
				: Promise.resolve(""),
			new Response(proc.stderr).text(),
			proc.exited,
		]);
		return { code, stderr, stdout };
	} finally {
		clearTimeout(timer);
	}
};
