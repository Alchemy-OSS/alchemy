import type { GameServerDto } from "@alchemy/shared/api";
import { gameHasPlayerList } from "@alchemy/shared/players";

import { can } from "@/lib/api";

/** Tabs of the server screen. */
export type ServerTab = "overview" | "console" | "players";

export const SERVER_TAB_LABELS: Record<ServerTab, string> = {
	console: "Console",
	overview: "Overview",
	players: "Players",
};

/**
 * Tabs the user may open: Console needs console.read; Players needs players
 * and a game with a player list (`gameHasPlayerList`).
 */
export function visibleTabs(server: GameServerDto): ServerTab[] {
	const tabs: ServerTab[] = ["overview"];
	if (can(server, "console.read")) {
		tabs.push("console");
	}
	if (can(server, "players") && gameHasPlayerList(server.gameId)) {
		tabs.push("players");
	}
	return tabs;
}
