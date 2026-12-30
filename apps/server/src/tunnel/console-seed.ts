import { createLogger, errorMessage } from "../lib/logger";
import type { ServerBus } from "../realtime/bus";
import type { ServerStore } from "../services/server-store";
import type { TunnelHub } from "./hub";

const log = createLogger("tunnel.console-seed");

const CONSOLE_SEED_LINES = 500;

export interface ConsoleSeedDeps {
	bus: ServerBus;
	hub: Pick<TunnelHub, "call">;
	store: Pick<ServerStore, "findById" | "fullDto">;
}

/**
 * The agent's `history` in front of the lines that already arrived as
 * events. The history was taken after those lines, so it holds them too;
 * what it has behind them still arrives as an event.
 */
export function mergeSeed(history: string[], live: string[]): string[] {
	if (live.length === 0) {
		return history;
	}
	for (let start = history.length - live.length; start >= 0; start -= 1) {
		if (live.every((line, index) => history[start + index] === line)) {
			return [...history.slice(0, start), ...live];
		}
	}
	return live.length >= history.length ? live : history;
}

/**
 * Fill the scrollback of a server from its agent once after an API start,
 * also when new lines arrived first. Sockets that opened before the agent
 * was back get a new `init` frame, so they show the older lines too.
 */
export async function seedConsoleFromAgent(
	{ bus, hub, store }: ConsoleSeedDeps,
	serverId: string
): Promise<void> {
	if (bus.isConsoleSeeded(serverId)) {
		return;
	}
	try {
		const { lines } = await hub.call(serverId, "console.history", {
			lines: CONSOLE_SEED_LINES,
		});
		const live = bus.consoleTail(serverId);
		const seeded = mergeSeed(lines, live);
		bus.seedConsole(serverId, seeded);
		if (seeded.length <= live.length || bus.subscriberCount(serverId) === 0) {
			return;
		}
		const server = await store.findById(serverId);
		if (server) {
			bus.publish(serverId, {
				consoleLines: bus.consoleTail(serverId, CONSOLE_SEED_LINES),
				server: store.fullDto(server),
				stats: bus.getStats(serverId),
				type: "init",
			});
		}
	} catch (error) {
		log.debug("console seed failed", {
			error: errorMessage(error),
			serverId,
		});
	}
}
