import { constants } from "node:fs";
import { lstat, open, readFile, realpath } from "node:fs/promises";
import { dirname } from "node:path";
import { AgentError, isErrno } from "../errors";
import { createLogger } from "../log";
import { type ExecResult, exec, readLines, sleep } from "../util";
import { hostMemoryBytes } from "./procfs";
import type {
	GameHandle,
	LineSink,
	RuntimeDriver,
	RuntimeExecResult,
	RuntimeUsage,
} from "./types";

const log = createLogger("runtime:systemd");

/** How often a followed unit's state is read. */
const POLL_MS = 2000;
/**
 * How long the unit must stay down before the game counts as exited, so a
 * `systemctl restart` or a `Restart=always` cycle is not reported as a stop.
 */
const DOWN_GRACE_MS = 12_000;
/** Console lines replayed from the journal when the agent attaches. */
const JOURNAL_BACKLOG = 50;
const SYSTEMCTL_TIMEOUT_MS = 15_000;
const UP_STATES = new Set([
	"active",
	"activating",
	"reloading",
	"deactivating",
]);
const CPU_USAGE_USEC = /^usage_usec (\d+)$/m;

export type CommandRunner = (
	args: string[],
	timeoutMs?: number
) => Promise<ExecResult>;

/** Starts a console line follower; the returned function stops it. */
export type JournalFollower = (unit: string, onLine: LineSink) => () => void;

export interface UnitStatus {
	activeState: string;
	controlGroup: string;
	exitStatus: number | null;
	loadState: string;
	result: string;
}

export interface SystemdDriverOptions {
	/** FIFO the unit reads as stdin; null leaves the console read-only. */
	consoleFifo: string | null;
	follow?: JournalFollower;
	readText?: (path: string) => Promise<string>;
	run?: CommandRunner;
	timings?: Partial<{ downGraceMs: number; pollMs: number }>;
	unit: string;
}

const defaultRun: CommandRunner = (args, timeoutMs = SYSTEMCTL_TIMEOUT_MS) =>
	exec(args, { timeoutMs });

/** `journalctl -f` of the unit, one console line per journal message. */
export const followJournal: JournalFollower = (unit, onLine) => {
	const proc = Bun.spawn(
		[
			"journalctl",
			"--unit",
			unit,
			"--follow",
			"--output",
			"cat",
			"--lines",
			String(JOURNAL_BACKLOG),
			"--no-pager",
		],
		{ stderr: "ignore", stdin: "ignore", stdout: "pipe" }
	);
	readLines(proc.stdout, onLine).catch((error: unknown) =>
		log.warn("journal follower failed", error)
	);
	return () => proc.kill();
};

/** Parse `systemctl show --property=...` output. */
export function parseUnitStatus(text: string): UnitStatus {
	const values = new Map<string, string>();
	for (const line of text.split("\n")) {
		const index = line.indexOf("=");
		if (index > 0) {
			values.set(line.slice(0, index), line.slice(index + 1).trim());
		}
	}
	const status = Number(values.get("ExecMainStatus"));
	return {
		activeState: values.get("ActiveState") ?? "unknown",
		controlGroup: values.get("ControlGroup") ?? "",
		exitStatus: Number.isInteger(status) ? status : null,
		loadState: values.get("LoadState") ?? "unknown",
		result: values.get("Result") ?? "",
	};
}

/**
 * Refuses console input unless the console FIFO's folder, and every folder
 * above it, belongs to root or the agent's own user and is closed to writes
 * by others (a folder above may be open when it is sticky, like `/tmp`).
 * Otherwise the game's user could replace the FIFO with something the agent
 * would then write to. No-op where the platform has no uids.
 */
export async function assertConsoleDirSafe(
	dir: string,
	agentUid: number | undefined = process.getuid?.()
): Promise<void> {
	if (agentUid === undefined) {
		return;
	}
	let current: string;
	try {
		current = await realpath(dir);
	} catch (error) {
		throw new AgentError(
			"not_running",
			`Could not open the game console: ${String(error)}`,
			{ cause: error }
		);
	}
	let isParent = true;
	for (;;) {
		const st = await lstat(current);
		const trustedOwner = st.uid === 0 || st.uid === agentUid;
		// biome-ignore lint/suspicious/noBitwiseOperators: file mode bits
		const othersWrite = (st.mode & 0o022) !== 0;
		// biome-ignore lint/suspicious/noBitwiseOperators: file mode bits
		const sticky = (st.mode & 0o1000) !== 0;
		if (!trustedOwner || (othersWrite && (isParent || !sticky))) {
			throw new AgentError(
				"unsupported",
				"The game console's folder can be changed by other users; console input is refused until only root or the agent's user can write to it"
			);
		}
		const parent = dirname(current);
		if (parent === current) {
			return;
		}
		current = parent;
		isParent = false;
	}
}

function isUp(status: UnitStatus): boolean {
	return UP_STATES.has(status.activeState);
}

/**
 * Follows an existing systemd unit (an "adopted" server, Alchemy-OSS/alchemy#55).
 * The unit keeps owning installs, updates and crash restarts: the agent only
 * reads its state and journal, writes console lines to its stdin FIFO and
 * asks systemd to start or stop it. It never removes, reinstalls or wipes.
 */
export class SystemdDriver implements RuntimeDriver {
	readonly kind = "systemd" as const;
	private readonly options: SystemdDriverOptions;
	private readonly run: CommandRunner;
	private readonly follow: JournalFollower;
	private readonly readText: (path: string) => Promise<string>;
	private readonly downGraceMs: number;
	private readonly pollMs: number;
	private lastCpu: { at: number; usec: number } | null = null;

	constructor(options: SystemdDriverOptions) {
		this.options = options;
		this.run = options.run ?? defaultRun;
		this.follow = options.follow ?? followJournal;
		this.readText = options.readText ?? ((path) => readFile(path, "utf8"));
		this.downGraceMs = options.timings?.downGraceMs ?? DOWN_GRACE_MS;
		this.pollMs = options.timings?.pollMs ?? POLL_MS;
	}

	private get unit(): string {
		return this.options.unit;
	}

	private async systemctl(args: string[], timeoutMs?: number): Promise<void> {
		const result = await this.run(["systemctl", ...args], timeoutMs);
		if (result.code !== 0) {
			throw new AgentError(
				"internal",
				`systemctl ${args[0]} ${this.unit} failed: ${result.stderr.trim() || `exit ${result.code}`}`
			);
		}
	}

	async status(): Promise<UnitStatus> {
		const result = await this.run([
			"systemctl",
			"show",
			this.unit,
			"--property=ActiveState,LoadState,Result,ExecMainStatus,ControlGroup",
			"--no-pager",
		]);
		if (result.code !== 0) {
			throw new AgentError(
				"internal",
				`Could not read the state of ${this.unit}: ${result.stderr.trim()}`
			);
		}
		return parseUnitStatus(result.stdout);
	}

	async attach(_config: unknown, onLine: LineSink): Promise<GameHandle | null> {
		const status = await this.status();
		return isUp(status) ? this.followUnit(onLine) : null;
	}

	exec(): Promise<RuntimeExecResult> {
		return Promise.reject(
			new AgentError(
				"unsupported",
				"An adopted server cannot run commands inside the game"
			)
		);
	}

	async hostPid(): Promise<number | null> {
		const result = await this.run([
			"systemctl",
			"show",
			this.unit,
			"--property=MainPID",
			"--value",
		]);
		const pid = Number(result.stdout.trim());
		return result.code === 0 && pid > 1 ? pid : null;
	}

	async install(): Promise<void> {
		// The machine's owner installs and updates the game (the unit does).
	}

	async launch(_config: unknown, onLine: LineSink): Promise<GameHandle> {
		const status = await this.status();
		if (status.loadState !== "loaded") {
			throw new AgentError(
				"not_running",
				`The game unit ${this.unit} is not installed on this machine`
			);
		}
		if (!isUp(status)) {
			// --no-block: the unit's own start steps (updates) can take minutes.
			await this.systemctl(["start", "--no-block", this.unit]);
		}
		return this.followUnit(onLine);
	}

	remove(): Promise<void> {
		return Promise.reject(
			new AgentError(
				"unsupported",
				"An adopted server is never reinstalled or removed by Alchemy"
			)
		);
	}

	async usage(handle: GameHandle | null): Promise<RuntimeUsage> {
		const memoryLimitBytes = await hostMemoryBytes();
		if (!handle) {
			return { cpuPercent: 0, memoryBytes: 0, memoryLimitBytes };
		}
		try {
			const { controlGroup } = await this.status();
			if (!controlGroup) {
				return { cpuPercent: 0, memoryBytes: 0, memoryLimitBytes };
			}
			const base = `/sys/fs/cgroup${controlGroup}`;
			const [memory, cpuStat] = await Promise.all([
				this.readText(`${base}/memory.current`),
				this.readText(`${base}/cpu.stat`),
			]);
			return {
				cpuPercent: this.cpuPercent(cpuStat),
				memoryBytes: Number(memory.trim()) || 0,
				memoryLimitBytes,
			};
		} catch (error) {
			log.debug("could not read the unit's usage", { error: String(error) });
			return { cpuPercent: 0, memoryBytes: 0, memoryLimitBytes };
		}
	}

	/** Percent of one core since the previous sample (like the process runtime). */
	private cpuPercent(cpuStat: string): number {
		const match = CPU_USAGE_USEC.exec(cpuStat);
		const usec = match?.[1] ? Number(match[1]) : 0;
		const now = performance.now();
		const last = this.lastCpu;
		this.lastCpu = { at: now, usec };
		if (!last || usec < last.usec || now <= last.at) {
			return 0;
		}
		const percent = ((usec - last.usec) / ((now - last.at) * 1000)) * 100;
		return Math.max(0, Math.round(percent * 10) / 10);
	}

	private async writeConsole(line: string): Promise<void> {
		const fifo = this.options.consoleFifo;
		if (!fifo) {
			throw new AgentError(
				"unsupported",
				"This adopted server has no console input set up; its console is read-only"
			);
		}
		// The game's own user must not be able to swap the FIFO for a link to
		// a file the agent can write: its folders must be closed to others.
		await assertConsoleDirSafe(dirname(fifo));
		let file: Awaited<ReturnType<typeof open>>;
		try {
			// Non-blocking: fails at once (ENXIO) when nothing reads the FIFO.
			// No-follow: never writes through a symlink at the FIFO's path.
			// Distinct flag bits, so the sum is the bitwise or.
			file = await open(
				fifo,
				constants.O_WRONLY + constants.O_NONBLOCK + constants.O_NOFOLLOW
			);
		} catch (error) {
			if (isErrno(error, "ELOOP")) {
				throw new AgentError(
					"unsupported",
					"The game console path is a link, not a pipe; console input is refused",
					{ cause: error }
				);
			}
			throw new AgentError(
				"not_running",
				isErrno(error, "ENXIO")
					? "The game is not reading its console"
					: `Could not open the game console: ${String(error)}`,
				{ cause: error }
			);
		}
		try {
			// Checked on the open descriptor, so nothing can be swapped in after.
			if (!(await file.stat()).isFIFO()) {
				throw new AgentError(
					"unsupported",
					"The game console path is not a pipe; console input is refused"
				);
			}
			await file.write(`${line}\n`);
		} finally {
			await file.close();
		}
	}

	/** A handle that lives while the unit is up, across systemd restarts. */
	private followUnit(onLine: LineSink): GameHandle {
		const stopFollow = this.follow(this.unit, onLine);
		let done = false;
		let stoppedByAgent = false;
		let lastStatus: UnitStatus | null = null;
		let resolveExit: (code: number | null) => void = () => undefined;
		const exited = new Promise<number | null>((resolve) => {
			resolveExit = resolve;
		});
		const finish = (code: number | null) => {
			if (!done) {
				done = true;
				stopFollow();
				resolveExit(code);
			}
		};
		const watch = async () => {
			let downSince: number | null = null;
			while (!done) {
				await sleep(this.pollMs);
				const status = await this.status().catch((error: unknown) => {
					log.warn("could not read the unit state", error);
					return null;
				});
				if (!status || done) {
					continue;
				}
				lastStatus = status;
				if (isUp(status)) {
					downSince = null;
					continue;
				}
				downSince ??= Date.now();
				if (stoppedByAgent || Date.now() - downSince >= this.downGraceMs) {
					finish(status.exitStatus);
				}
			}
		};
		watch().catch((error: unknown) => log.error("unit watch failed", error));
		const waitExit = (ms: number) =>
			Promise.race([exited, sleep(ms).then(() => undefined)]);

		return {
			exited,
			kill: async () => {
				stoppedByAgent = true;
				await this.systemctl(["stop", "--no-block", this.unit]);
				await this.systemctl(["kill", "--signal=SIGKILL", this.unit]);
				await waitExit(5000);
			},
			pid: null,
			release: () => finish(null),
			stoppedOutside: () => !stoppedByAgent && lastStatus?.result === "success",
			terminate: async (graceSeconds?: number) => {
				stoppedByAgent = true;
				// systemd applies the unit's own stop timeout and then SIGKILL.
				const seconds = Math.max(graceSeconds ?? 0, 90);
				await this.systemctl(["stop", this.unit], (seconds + 30) * 1000);
				await waitExit(this.pollMs * 3);
			},
			write: async (line: string) => {
				if (done) {
					throw new AgentError("not_running", "The game is not running");
				}
				await this.writeConsole(line);
			},
		};
	}
}
