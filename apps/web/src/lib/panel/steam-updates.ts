import type { GameServerDto } from "@alchemy/shared/api";
import type {
	SteamUpdateNowResponse,
	SteamUpdatesDto,
} from "@alchemy/shared/steam-updates";

import { queryKeys } from "@/lib/query-keys";

/**
 * Copy and small rules of the "Game updates" card (parity gap 23). Plain
 * words for people who are not technical: "sleep", "asleep", no SteamCMD.
 */

export const steamUpdatesKey = (id: string) =>
	[...queryKeys.server(id), "steam-updates"] as const;

/** Asleep or falling asleep: an update waits for the next wake. */
export function serverAsleep(server: Pick<GameServerDto, "status">): boolean {
	return server.status === "hibernated" || server.status === "hibernating";
}

/** One sentence on when the game updates today. */
export function updateScheduleText(dto: SteamUpdatesDto): string {
	if (!dto.settings.autoUpdate) {
		return "Automatic updates are off. The game only updates when you press Update now.";
	}
	if (dto.autoUpdateSwitch) {
		return "The game checks for an update every time the server starts or wakes.";
	}
	return "The game checks for an update every time the server starts or wakes. Its server software cannot turn this off.";
}

/** What "Update now" does for this game's files. */
export function fileCheckText(dto: SteamUpdatesDto): string {
	switch (dto.validate) {
		case "once":
			return "Update now also checks every game file and repairs broken ones, which makes that start slower.";
		case "always":
			return "Every update also checks the game files and repairs broken ones.";
		default:
			return "Update now downloads the newest version. This game's server software cannot check the files.";
	}
}

/** Toast after "Update now". */
export function updateNowMessage(
	result: SteamUpdateNowResponse,
	asleep: boolean
): string {
	if (result.restarting) {
		return "Restarting to update the game. Players are disconnected for a moment.";
	}
	if (asleep) {
		return "The game updates the next time the server wakes.";
	}
	return "The game updates the next time it starts.";
}

/** Text shown while an update waits for the next start. */
export function pendingText(asleep: boolean): string {
	return asleep
		? "An update is waiting. It runs when the server wakes."
		: "An update is waiting. It runs when the game starts.";
}

/** The branch value to save for a switch branch (empty: the normal version). */
export function switchBranchValue(
	beta: Extract<SteamUpdatesDto["beta"], { kind: "switch" }>,
	on: boolean
): string {
	return on ? beta.branch : "";
}

/** Whether the typed branch differs from the saved one (spaces ignored). */
export function branchChanged(saved: string, typed: string): boolean {
	return saved.trim() !== typed.trim();
}
