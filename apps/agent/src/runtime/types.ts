import type { GameRuntimeConfig } from "@alchemy/shared/protocol";

export type LineSink = (line: string) => void;
export type ProgressSink = (message: string, progress: number) => void;

/** A running game instance (container or process). */
export interface GameHandle {
	/** Resolves with the exit code (null if unknown) once the game has exited. */
	readonly exited: Promise<number | null>;
	/** Forcefully kill the game. */
	kill: () => Promise<void>;
	/** Host pid of the game (process runtime only). */
	readonly pid: number | null;
	/**
	 * systemd runtime: stop following the unit and leave the game running
	 * (the agent shuts down; the operator's unit is not the agent's to stop).
	 */
	release?: () => void;
	/**
	 * systemd runtime: the unit was stopped cleanly from outside the agent
	 * (its owner ran `systemctl stop`), so the exit is not a crash.
	 */
	stoppedOutside?: () => boolean;
	/**
	 * Polite OS-level stop: SIGTERM (process) / `docker stop -t <grace>`
	 * (docker), then a kill once `graceSeconds` passed (default: the stop
	 * grace of the config the game was launched with, 10 when it has none).
	 */
	terminate: (graceSeconds?: number) => Promise<void>;
	/** Write one line to the game's stdin. */
	write: (line: string) => Promise<void>;
}

/**
 * docker: the game container Alchemy creates. process: a child process.
 * systemd: an existing systemd unit the agent follows ("adopted" servers);
 * the unit keeps owning restarts, installs and updates.
 */
export type RuntimeKind = "docker" | "process" | "systemd";

export interface RuntimeUsage {
	cpuPercent: number;
	memoryBytes: number;
	memoryLimitBytes: number;
}

export interface RuntimeExecResult {
	code: number;
	stderr: string;
	stdout: string;
}

export interface RuntimeExecOptions {
	/** Kill the command after this many ms (default 10 s). */
	timeoutMs?: number;
}

export interface RuntimeDriver {
	/** Re-attach to a game that survived an agent restart, or clean up orphans. */
	attach: (
		config: GameRuntimeConfig,
		onLine: LineSink
	) => Promise<GameHandle | null>;
	/**
	 * Run a command inside the running game environment (docker: `docker exec`
	 * in the game container). Throws `unsupported` for runtimes without one
	 * and `not_running` when the game is not running.
	 */
	exec: (
		args: string[],
		options?: RuntimeExecOptions
	) => Promise<RuntimeExecResult>;
	/**
	 * Host pid of the running game when the handle does not carry one
	 * (docker: the container's init process). Used by the v5 e2e pid seam.
	 */
	hostPid?: () => Promise<number | null>;
	/** Download/prepare everything needed to launch (e.g. docker pull). */
	install: (
		config: GameRuntimeConfig,
		onProgress: ProgressSink,
		signal: AbortSignal
	) => Promise<void>;
	readonly kind: RuntimeKind;
	/** Launch the game (recreating the container when the config changed). */
	launch: (config: GameRuntimeConfig, onLine: LineSink) => Promise<GameHandle>;
	/** Remove the container / cached install so the next launch starts fresh. */
	remove: () => Promise<void>;
	usage: (handle: GameHandle | null) => Promise<RuntimeUsage>;
}

export const ZERO_USAGE: RuntimeUsage = {
	cpuPercent: 0,
	memoryBytes: 0,
	memoryLimitBytes: 0,
};
