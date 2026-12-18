import {
	consoleSafe,
	type SteamUpdateProfile,
} from "@alchemy/shared/steam-updates";

import type { AppDeps } from "../types";

/**
 * #93: small helpers of the game update watch (steam-update-watch.ts):
 * console restart signals, the in-game chat command and the player count.
 */

/** Lines Source 1 servers print when Steam wants them updated. */
const RESTART_MARKERS = [
	"MasterRequestRestart",
	"needs to be restarted in order to receive the latest update",
];

/** Console restart signals per server, taken by the next watch step. */
const restartSignals = new Map<string, Date>();

/** Called with each batch of console lines from an agent. */
export function noteSteamConsoleLines(
	serverId: string,
	lines: readonly string[],
	now = new Date()
): void {
	if (lines.some(isRestartLine)) {
		restartSignals.set(serverId, now);
	}
}

/** Whether a console line is Steam asking the server to update. */
export function isRestartLine(line: string): boolean {
	return RESTART_MARKERS.some((marker) => line.includes(marker));
}

/** Take (and forget) the console signal of a server; for the watch and tests. */
export function takeRestartSignal(serverId: string): Date | null {
	const signal = restartSignals.get(serverId) ?? null;
	restartSignals.delete(serverId);
	return signal;
}

/** `say "<text>"` with anything that could end the command removed. */
export function chatCommand(
	profile: SteamUpdateProfile,
	text: string
): string | null {
	if (!profile.chatCommand) {
		return null;
	}
	const clean = [...text].filter((char) => consoleSafe(char)).join("");
	return clean.trim() ? `${profile.chatCommand} "${clean.trim()}"` : null;
}

/** Human players online, or null when the game reports none. */
export function playersOnline(
	bus: Pick<AppDeps["bus"], "getPlayers" | "getStats">,
	serverId: string
): number | null {
	const players = bus.getPlayers(serverId);
	if (players?.supported) {
		return players.online;
	}
	return bus.getStats(serverId)?.players?.online ?? null;
}

export function toDate(value: Date | string | null | undefined): Date | null {
	if (!value) {
		return null;
	}
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? null : date;
}
