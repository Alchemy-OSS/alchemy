import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { ServerSocketMessage } from "@alchemy/shared/api";
import { hasPermission, type ServerAccess } from "@alchemy/shared/permissions";

import type { ServerBus } from "../realtime/bus";
import type { ServerStore } from "../services/server-store";
import type { TunnelHub } from "../tunnel/hub";

/** Console lines the `init` frame carries. */
export const CONSOLE_INIT_LINES = 500;
const AGENT_HISTORY_TIMEOUT_MS = 5000;

export type InitFrame = Extract<ServerSocketMessage, { type: "init" }>;

export interface InitDeps {
	bus: Pick<ServerBus, "consoleSize" | "consoleTail" | "getStats">;
	hub: Pick<TunnelHub, "call" | "isConnected">;
	store: Pick<ServerStore, "findById" | "fullDto">;
}

/** The agent's own scrollback; null when it could not answer. */
async function agentHistory(
	hub: InitDeps["hub"],
	serverId: string
): Promise<string[] | null> {
	try {
		const { lines } = await hub.call(
			serverId,
			"console.history",
			{ lines: CONSOLE_INIT_LINES },
			{ timeoutMs: AGENT_HISTORY_TIMEOUT_MS }
		);
		return lines;
	} catch {
		return null;
	}
}

/**
 * The first frame of a panel socket: the fresh server record, its stats
 * and the newest console lines (empty without `console.read`), so the
 * console shows its scrollback with the first message. When the bus holds
 * no scrollback yet (API restart, idle eviction), the agent is asked for
 * it while the server record loads, not after.
 *
 * `markSnapshot` runs once, at the moment the console lines were taken:
 * console frames the socket queued before it are in the lines, frames
 * queued after it are not and must still be sent.
 */
export async function buildInitFrame(
	deps: InitDeps,
	serverId: string,
	fallback: GameServerDoc,
	access: ServerAccess,
	markSnapshot: () => void
): Promise<InitFrame> {
	const canRead = hasPermission(access, "console.read");
	const askAgent =
		canRead &&
		deps.bus.consoleSize(serverId) === 0 &&
		deps.hub.isConnected(serverId);
	const [fresh, fromAgent] = await Promise.all([
		deps.store.findById(serverId),
		askAgent
			? agentHistory(deps.hub, serverId).then((lines) => {
					if (lines) {
						markSnapshot();
					}
					return lines;
				})
			: Promise.resolve(null),
	]);
	let consoleLines: string[] = [];
	if (fromAgent) {
		consoleLines = fromAgent;
	} else {
		markSnapshot();
		if (canRead) {
			consoleLines = deps.bus.consoleTail(serverId, CONSOLE_INIT_LINES);
		}
	}
	return {
		consoleLines,
		server: deps.store.fullDto(fresh ?? fallback, access),
		stats: deps.bus.getStats(serverId),
		type: "init",
	};
}
