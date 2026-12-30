"use client";

import type {
	ClientSocketMessage,
	GameServerDto,
	PowerAction,
	ServerSocketMessage,
} from "@alchemy/shared/api";
import { type ServerAccess, serverAccess } from "@alchemy/shared/permissions";
import type { PowerState, Stats } from "@alchemy/shared/protocol";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { useEarlyConsole } from "@/lib/early-view";
import { routes } from "@/lib/routes";
import { gainsConsole } from "./access";
import type { JobFrame } from "./jobs";
import { endLeaving } from "./leaving";
import type { DiskAlert } from "./live-state";
import {
	FALLBACK_CONSOLE_LINES,
	FALLBACK_POLL_MS,
	newConsoleLines,
	untilRefused,
} from "./panel-fallback";
import {
	openPanelSocket,
	type PanelSocket,
	type SocketStatus,
} from "./panel-socket";
import {
	cacheAccess,
	cacheBackup,
	cacheBackupRecord,
	cacheJobFrame,
	cachePlayers,
	cachePowerState,
	cacheSchedule,
	cacheServer,
	dropServer,
	invalidateServer,
	refetchActivity,
	refetchAfterStatusChange,
} from "./server-socket-cache";
import { appendStats, type StatsPoint } from "./stats-history";
import { type ConsoleListener, useConsoleBuffer } from "./use-console-buffer";
import { type PowerWaitResult, usePowerWaiters } from "./use-power-waiters";

/** Close code the API uses after removing the caller's membership (F5). */
const ACCESS_REVOKED_CLOSE_CODE = 4403;

export interface InstallProgress {
	message: string;
	/** 0..1 */
	progress: number;
	updatedAt: number;
}

export interface LiveJob {
	/** Log text appended over the socket since the page loaded. */
	logAppend: string;
	status: string;
}

export interface ServerSocketValue {
	/** Clear the local console buffer (does not affect the server). */
	clearConsole: () => void;
	connected: boolean;
	/**
	 * Latest disk threshold frame (v3 H9, agents with "disk-events"); null
	 * until one arrives or once usage fell back below every threshold.
	 */
	disk: DiskAlert | null;
	/**
	 * Append a local echo of a sent command (`> cmd`, dimmed) to the console
	 * buffer (v4 U5); only this browser sees it.
	 */
	echoCommand: (command: string) => void;
	/** Snapshot of the current console buffer. */
	getConsoleLines: () => string[];
	install: InstallProgress | null;
	jobs: Record<string, LiveJob>;
	/**
	 * Merge a longer server history in front of the buffer (v7 P5 "Load
	 * more history"); listeners get a "reset" with the merged lines.
	 */
	loadConsoleHistory: (history: string[]) => void;
	/**
	 * The live connection is refused or down (#65), so the panel refreshes
	 * stats, status and the console over plain requests every few seconds.
	 */
	polling: boolean;
	powerState: PowerState | null;
	/** Force an immediate reconnect (e.g. from a "Retry" button). */
	reconnect: () => void;
	/** Number of reconnect attempts since the last successful connection. */
	reconnectAttempt: number;
	sendCommand: (command: string) => Promise<void>;
	sendPower: (action: PowerAction) => Promise<void>;
	server: GameServerDto | null;
	stats: Stats | null;
	statsHistory: StatsPoint[];
	status: SocketStatus;
	/** Subscribe to console output. The listener first receives a "reset" with the current buffer. */
	subscribeConsole: (listener: ConsoleListener) => () => void;
	/**
	 * Resolve once the game's power state settles `action` (v3 U4): running
	 * after start/restart, stopped after stop/kill, "failed" on a crash, or
	 * "timeout" after `timeoutMs` without a matching state.
	 */
	waitForPower: (
		action: PowerAction,
		timeoutMs?: number
	) => Promise<PowerWaitResult>;
}

export const ServerSocketContext = createContext<ServerSocketValue | null>(
	null
);

/** Access the panel's shared live socket (must be inside the server panel layout). */
export function useServerSocket(): ServerSocketValue {
	const value = useContext(ServerSocketContext);
	if (!value) {
		throw new Error(
			"useServerSocket must be used inside <ServerPanelProvider>"
		);
	}
	return value;
}

function toastBackupFailed(name: string, error: string | null | undefined) {
	const reason = error ? `: ${error}` : "";
	toast.error(`Backup "${name}" failed${reason}`);
}

function appendJobLog(
	jobs: Record<string, LiveJob>,
	frame: JobFrame
): Record<string, LiveJob> {
	return {
		...jobs,
		[frame.jobId]: {
			logAppend: (jobs[frame.jobId]?.logAppend ?? "") + frame.logAppend,
			status: frame.status,
		},
	};
}

/**
 * Owns the single WebSocket for a server panel. Use once (in the layout) and
 * share the result through `ServerSocketContext`.
 */
export function useServerSocketConnection(
	id: string,
	enabled: boolean
): ServerSocketValue {
	const queryClient = useQueryClient();
	const router = useRouter();
	const consoleBuffer = useConsoleBuffer();
	useEarlyConsole(id, consoleBuffer.replace);
	const power = usePowerWaiters();
	const [status, setStatus] = useState<SocketStatus>("connecting");
	/** Set once the membership was removed; stops reconnecting. */
	const revokedRef = useRef<boolean>(false);
	const [server, setServer] = useState<GameServerDto | null>(null);
	const [powerState, setPowerState] = useState<PowerState | null>(null);
	const [stats, setStats] = useState<Stats | null>(null);
	const [statsHistory, setStatsHistory] = useState<StatsPoint[]>([]);
	const [install, setInstall] = useState<InstallProgress | null>(null);
	const [jobs, setJobs] = useState<Record<string, LiveJob>>({});
	const [disk, setDisk] = useState<DiskAlert | null>(null);
	const [reconnectAttempt, setReconnectAttempt] = useState(0);
	const [reconnectNonce, setReconnectNonce] = useState(0);
	const [polling, setPolling] = useState(false);
	const socketRef = useRef<PanelSocket | null>(null);
	const lastStatsRef = useRef<Stats | null>(null);
	/** What the open connection may show, as the API last said. */
	const accessRef = useRef<ServerAccess | null>(null);

	const pushStats = useCallback((sample: Stats) => {
		setStats(sample);
		setStatsHistory((prev) => appendStats(prev, sample, lastStatsRef.current));
		lastStatsRef.current = sample;
	}, []);

	const showPowerState = useCallback(
		(state: PowerState | null) => {
			setPowerState(state);
			power.notify(state);
		},
		[power]
	);

	const applyServer = useCallback(
		(next: GameServerDto) => {
			setServer(next);
			showPowerState(next.powerState);
			cacheServer(queryClient, id, next);
		},
		[id, queryClient, showPowerState]
	);

	const applyAccess = useCallback(
		(access: ServerAccess | null) => {
			if (access) {
				const needsHistory = gainsConsole(accessRef.current, access);
				accessRef.current = access;
				cacheAccess(queryClient, id, access);
				if (needsHistory) {
					setReconnectNonce((n) => n + 1);
				}
				return;
			}
			revokedRef.current = true;
			if (!endLeaving(id)) {
				toast.error("Your access was removed");
			}
			dropServer(queryClient, id);
			router.replace(routes.dashboard);
		},
		[id, queryClient, router]
	);

	const handleFrame = useCallback(
		(frame: ServerSocketMessage) => {
			switch (frame.type) {
				case "init":
					accessRef.current = serverAccess(frame.server);
					endLeaving(id);
					consoleBuffer.replace(frame.consoleLines);
					applyServer(frame.server);
					if (frame.stats) {
						pushStats(frame.stats);
					}
					// A still-raised disk level is replayed right after init.
					setDisk(null);
					return;
				case "console":
					consoleBuffer.append(frame.lines);
					return;
				case "stats":
					pushStats(frame.stats);
					return;
				case "power":
					showPowerState(frame.state);
					cachePowerState(queryClient, id, frame.state);
					if (frame.state !== "installing") {
						setInstall(null);
					}
					return;
				case "server":
					applyServer(frame.server);
					refetchAfterStatusChange(queryClient, id);
					return;
				case "install":
					setInstall({
						message: frame.message,
						progress: frame.progress,
						updatedAt: Date.now(),
					});
					return;
				case "job":
					setJobs((prev) => appendJobLog(prev, frame));
					cacheJobFrame(queryClient, id, frame);
					return;
				case "backup":
					cacheBackup(queryClient, id, frame.backup);
					if (frame.backup.status === "failed") {
						toastBackupFailed(frame.backup.name, frame.backup.error);
					}
					return;
				case "backupRecord":
					cacheBackupRecord(queryClient, id, frame.record, frame.deleted);
					if (frame.record.status === "failed" && frame.record.error) {
						toastBackupFailed(frame.record.name, frame.record.error);
					}
					return;
				case "error":
					toast.error(frame.message);
					return;
				case "players":
					cachePlayers(queryClient, id, frame.players);
					return;
				case "schedule":
					cacheSchedule(queryClient, id, frame.schedule);
					return;
				case "access":
					applyAccess(frame.access);
					return;
				case "disk":
					setDisk(
						frame.level === null
							? null
							: { at: frame.at, level: frame.level, usedPct: frame.usedPct }
					);
					refetchActivity(queryClient, id);
					return;
				default:
					return;
			}
		},
		[
			applyAccess,
			applyServer,
			consoleBuffer,
			id,
			pushStats,
			queryClient,
			showPowerState,
		]
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: reconnectNonce intentionally forces a fresh connection.
	useEffect(() => {
		setPolling(false);
		if (!enabled) {
			setStatus("closed");
			return;
		}
		const socket = openPanelSocket(api.socketUrl(id), {
			canRetry: () => !revokedRef.current,
			onDrop: (code) => {
				if (code === ACCESS_REVOKED_CLOSE_CODE) {
					applyAccess(null);
					return;
				}
				// The upgrade may have been rejected (401/404); refresh the server
				// query so the shell can stop reconnecting on auth/not-found errors.
				invalidateServer(queryClient, id);
			},
			onFallback: setPolling,
			onFrame: handleFrame,
			onRetry: setReconnectAttempt,
			onStatus: setStatus,
		});
		socketRef.current = socket;
		return () => {
			socketRef.current = null;
			socket.close();
		};
	}, [applyAccess, enabled, handleFrame, id, queryClient, reconnectNonce]);

	// Without the live connection (#65): stats, power state and the console
	// over plain requests. The console read stops once it is refused (no
	// console permission); after any other error the next refresh tries again.
	useEffect(() => {
		if (!(enabled && polling)) {
			return;
		}
		let stopped = false;
		let lastConsole: string[] | null = null;
		const refreshStats = async () => {
			const { state, stats: sample } = await api.stats(id);
			if (stopped) {
				return;
			}
			if (sample) {
				pushStats(sample);
			}
			if (state) {
				showPowerState(state);
				cachePowerState(queryClient, id, state);
			}
		};
		const refreshConsole = untilRefused(async () => {
			const { lines } = await api.consoleHistory(id, FALLBACK_CONSOLE_LINES);
			if (stopped) {
				return;
			}
			const added = lastConsole ? newConsoleLines(lastConsole, lines) : null;
			if (added) {
				consoleBuffer.append(added);
			} else {
				consoleBuffer.replace(lines);
			}
			lastConsole = lines;
		});
		const refresh = () => {
			if (document.visibilityState === "hidden") {
				return;
			}
			refreshStats().catch(() => {
				// The next refresh tries again.
			});
			refreshConsole();
		};
		refresh();
		const timer = setInterval(refresh, FALLBACK_POLL_MS);
		return () => {
			stopped = true;
			clearInterval(timer);
		};
	}, [
		consoleBuffer,
		enabled,
		id,
		polling,
		pushStats,
		queryClient,
		showPowerState,
	]);

	const sendCommand = useCallback(
		async (command: string) => {
			const trimmed = command.trim();
			if (!trimmed) {
				return;
			}
			const message: ClientSocketMessage = {
				command: trimmed,
				type: "command",
			};
			if (socketRef.current?.send(message)) {
				return;
			}
			await api.command(id, trimmed);
		},
		[id]
	);

	const sendPower = useCallback(
		async (action: PowerAction) => {
			// REST (not the socket) so failures surface as errors to the caller.
			await api.power(id, action);
			invalidateServer(queryClient, id);
		},
		[id, queryClient]
	);

	const reconnect = useCallback(() => setReconnectNonce((n) => n + 1), []);

	return useMemo(
		() => ({
			clearConsole: consoleBuffer.clear,
			connected: status === "open",
			disk,
			echoCommand: consoleBuffer.echo,
			getConsoleLines: consoleBuffer.getLines,
			install,
			jobs,
			loadConsoleHistory: consoleBuffer.loadHistory,
			polling,
			powerState,
			reconnect,
			reconnectAttempt,
			sendCommand,
			sendPower,
			server,
			stats,
			statsHistory,
			status,
			subscribeConsole: consoleBuffer.subscribe,
			waitForPower: power.waitFor,
		}),
		[
			consoleBuffer,
			disk,
			install,
			jobs,
			polling,
			power,
			powerState,
			reconnect,
			reconnectAttempt,
			sendCommand,
			sendPower,
			server,
			stats,
			statsHistory,
			status,
		]
	);
}
