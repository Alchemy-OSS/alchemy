import { stripAnsi } from "../job-log";
import { pipeLines } from "./process-output";

/** Default limit of one `alchemy` CLI run. */
export const ALCHEMY_TIMEOUT_MS = 30 * 60_000;
const KILL_GRACE_MS = 15_000;
/** Output kept in memory per run (the tail wins). */
const MAX_OUTPUT_CHARS = 512 * 1024;
const TAIL_LINES = 30;

/** A failed CLI run, with its output (for the SSH retry). */
export class CliFailure extends Error {
	readonly output: string;

	constructor(message: string, output: string) {
		super(message);
		this.name = "CliFailure";
		this.output = output;
	}
}

export interface AlchemyCliCommand {
	cmd: string[];
	cwd: string;
	env: Record<string, string>;
}

export interface AlchemyCliRun {
	/** "deploy" or "destroy", for messages. */
	action: string;
	/** Each output line, without ANSI colours. */
	log: (line: string) => void;
	signal: AbortSignal;
	timeoutMs?: number;
}

/**
 * Run the alchemy CLI once (a game server stage or a zone waker): resolves
 * with its output, throws {@link CliFailure} on a non-zero exit (with the
 * last lines) and an Error on timeout or abort.
 */
export async function runAlchemyCli(
	command: AlchemyCliCommand,
	run: AlchemyCliRun
): Promise<string> {
	const proc = Bun.spawn(command.cmd, {
		cwd: command.cwd,
		env: command.env,
		stderr: "pipe",
		stdin: "ignore",
		stdout: "pipe",
	});
	let output = "";
	const tail: string[] = [];
	const onLine = (raw: string) => {
		const line = stripAnsi(raw);
		output += `${line}\n`;
		if (output.length > MAX_OUTPUT_CHARS) {
			output = output.slice(-MAX_OUTPUT_CHARS / 2);
		}
		tail.push(line);
		if (tail.length > TAIL_LINES) {
			tail.shift();
		}
		run.log(line);
	};
	const timeoutMs = run.timeoutMs ?? ALCHEMY_TIMEOUT_MS;
	let timedOut = false;
	const kill = () => {
		proc.kill("SIGTERM");
		setTimeout(() => {
			if (proc.exitCode === null) {
				proc.kill("SIGKILL");
			}
		}, KILL_GRACE_MS).unref?.();
	};
	const timer = setTimeout(() => {
		timedOut = true;
		kill();
	}, timeoutMs);
	const onAbort = () => kill();
	run.signal.addEventListener("abort", onAbort, { once: true });
	try {
		const [exitCode] = await Promise.all([
			proc.exited,
			pipeLines(proc.stdout, onLine),
			pipeLines(proc.stderr, onLine),
		]);
		if (timedOut) {
			throw new Error(
				`alchemy ${run.action} timed out after ${Math.round(timeoutMs / 60_000)} min`
			);
		}
		if (run.signal.aborted) {
			throw new Error(`alchemy ${run.action} was aborted`);
		}
		if (exitCode !== 0) {
			const lastLines = tail
				.filter((l) => l.trim() !== "")
				.slice(-12)
				.join("\n");
			throw new CliFailure(
				`alchemy ${run.action} exited with code ${exitCode}\n${lastLines}`,
				output
			);
		}
	} finally {
		clearTimeout(timer);
		run.signal.removeEventListener("abort", onAbort);
	}
	return output;
}
