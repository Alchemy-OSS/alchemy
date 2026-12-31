import type { GameServerDto, ServerStatus } from "@alchemy/shared/api";

import { TRANSITIONAL_STATUSES } from "@/lib/server-status";

/** How long an open tab stays in place while the server reconnects. */
export const RECONNECT_GRACE_MS = 60_000;

/** The statuses from which a lost connection comes back by itself. */
const RUNNING: ReadonlySet<ServerStatus> = new Set(["active", "unreachable"]);

/**
 * What a tab that needs the live connection shows (#298):
 * - `open`: the tab;
 * - `reconnecting`: the tab, with a note above it;
 * - `closed`: a screen or note instead of the tab.
 */
export type AgentView = "closed" | "open" | "reconnecting";

/** Whether a tab that was open may come back as it was. */
export function keepsTab(status: ServerStatus, wasOpen: boolean): boolean {
	return wasOpen && RUNNING.has(status);
}

export function agentView(state: {
	available: boolean;
	status: ServerStatus;
	/** The connection has been away for {@link RECONNECT_GRACE_MS}. */
	waitedOut: boolean;
	/** The tab was open before the connection went away. */
	wasOpen: boolean;
}): AgentView {
	if (state.available) {
		return "open";
	}
	if (state.status === "unreachable" || state.waitedOut) {
		return "closed";
	}
	return keepsTab(state.status, state.wasOpen) ? "reconnecting" : "closed";
}

/** How often the panel asks for the server's state, or false for never. */
export function pollInterval(
	server: Pick<GameServerDto, "agentConnected" | "status"> | undefined,
	socketConnected: boolean
): number | false {
	if (!server || server.status === "deleted") {
		return false;
	}
	const busy =
		TRANSITIONAL_STATUSES.has(server.status) ||
		server.status === "pending_payment" ||
		server.status === "unreachable" ||
		// A short drop: the connection is usually back within seconds (#298).
		(server.status === "active" && !server.agentConnected);
	if (socketConnected) {
		// Server frames keep us up to date; poll slowly as a safety net during transitions.
		return busy ? 10_000 : false;
	}
	return busy ? 4000 : 30_000;
}
