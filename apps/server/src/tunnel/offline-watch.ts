import {
	GameServer,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import { HEARTBEAT_INTERVAL_MS } from "@alchemy/shared/protocol";
import type { QueryFilter } from "mongoose";

import { createLogger, errorMessage } from "../lib/logger";
import type { JobQueue } from "../provisioner/queue";
import type { ServerStore } from "../services/server-store";
import type { TunnelHub } from "./hub";

const log = createLogger("tunnel.offline");

export const AGENT_SILENT_MESSAGE = "The server's agent stopped responding";

/**
 * How long agents have to come back after an API start. An agent may need
 * 40 s to notice a dead tunnel, up to 10 s until it looks, and up to 30 s
 * between two attempts, so the grace of a normal disconnect is too short.
 */
export const RETURN_GRACE_MS = HEARTBEAT_INTERVAL_MS * 12;

export interface OfflineWatchDeps {
	getHub: () => Pick<TunnelHub, "isConnected">;
	queue: Pick<JobQueue, "hasPendingJob">;
	store: Pick<ServerStore, "update">;
}

/** Servers whose agent should be connected, narrowed by `extra`. */
function awaitingAgent(
	extra: Record<string, unknown> = {}
): QueryFilter<GameServerFields> {
	const filter: Record<string, unknown> = {
		desiredState: "running",
		status: { $in: ["active", "installing"] },
		...extra,
	};
	return filter as QueryFilter<GameServerFields>;
}

/**
 * Marks a server unreachable unless its agent came back. `connectedAt` is
 * the server's `agent.connectedAt` from when the wait began. Every hello
 * writes a new one, so a connection that arrives at the same moment wins.
 * "busy": a job is pending, which may replace the machine; look again later.
 */
export async function markIfAway(
	deps: OfflineWatchDeps,
	serverId: string,
	connectedAt: Date | null
): Promise<"busy" | "marked" | "settled"> {
	if (deps.getHub().isConnected(serverId)) {
		return "settled";
	}
	const stillAway = awaitingAgent({ "agent.connectedAt": connectedAt });
	if (await deps.queue.hasPendingJob(serverId)) {
		const found = await GameServer.exists({
			_id: serverId,
			...stillAway,
		}).exec();
		return found ? "busy" : "settled";
	}
	const marked = await deps.store.update(
		serverId,
		{
			$set: {
				// A crashed API left this true.
				agentConnected: false,
				status: "unreachable",
				statusMessage: AGENT_SILENT_MESSAGE,
			},
		},
		stillAway
	);
	return marked ? "marked" : "settled";
}

export interface OfflineWatch {
	/** The agent is back. */
	cancel: (serverId: string) => void;
	/** Run {@link markIfAway} after the grace, again while a job is pending. */
	expect: (serverId: string, connectedAt: Date | null | undefined) => void;
	stop: () => void;
}

export function createOfflineWatch(
	deps: OfflineWatchDeps,
	graceMs: number
): OfflineWatch {
	const timers = new Map<string, ReturnType<typeof setTimeout>>();

	const expect = (serverId: string, connectedAt: Date | null | undefined) => {
		clearTimeout(timers.get(serverId));
		const timer = setTimeout(async () => {
			let busy = false;
			try {
				const result = await markIfAway(deps, serverId, connectedAt ?? null);
				busy = result === "busy";
			} catch (error) {
				log.warn("failed to mark unreachable", {
					error: errorMessage(error),
					serverId,
				});
			}
			// Canceled, stopped or replaced by a newer wait during the check.
			if (timers.get(serverId) !== timer) {
				return;
			}
			timers.delete(serverId);
			if (busy) {
				expect(serverId, connectedAt);
			}
		}, graceMs);
		timer.unref?.();
		timers.set(serverId, timer);
	};

	return {
		cancel: (serverId) => {
			clearTimeout(timers.get(serverId));
			timers.delete(serverId);
		},
		expect,
		stop: () => {
			for (const timer of timers.values()) {
				clearTimeout(timer);
			}
			timers.clear();
		},
	};
}

/**
 * #193: the wait after a disconnect lives in memory and ends with the
 * process, so each API start waits once for every agent that should be
 * connected. Call it before HTTP listens (no agent can say hello yet) and
 * never on a release standby. Returns the function that stops the wait.
 */
export async function startReturnWatch(
	deps: Pick<OfflineWatchDeps, "queue" | "store"> & {
		hub: Pick<TunnelHub, "isConnected">;
	},
	graceMs = RETURN_GRACE_MS
): Promise<() => void> {
	const { hub, queue, store } = deps;
	const watch = createOfflineWatch(
		{ getHub: () => hub, queue, store },
		graceMs
	);
	try {
		const servers = await GameServer.find(awaitingAgent())
			.select({ agent: 1 })
			.lean()
			.exec();
		for (const server of servers) {
			watch.expect(server._id.toString(), server.agent?.connectedAt);
		}
	} catch (error) {
		log.error("waiting for agents after the start failed", {
			error: errorMessage(error),
		});
	}
	return watch.stop;
}
