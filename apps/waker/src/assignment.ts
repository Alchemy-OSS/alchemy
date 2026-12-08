/** What the waker reads of one assignment: port roles and the sleep reason. */
import { GAMES, type GameId } from "@alchemy/shared/games";
import type { WakerAssignment } from "@alchemy/shared/waker";

import type { SleepReason } from "./texts";

type PortRole = "game" | "rcon" | "sourcetv" | "other";

/** Role of a port for a game, from the catalog (`game`, `rcon`, …). */
export function portRole(
	gameId: GameId,
	port: number,
	protocol: "tcp" | "udp"
): PortRole {
	const entry = GAMES[gameId].ports.find(
		(p) => p.port === port && p.protocol === protocol
	);
	if (!entry) {
		return "other";
	}
	if (
		entry.name === "game" ||
		entry.name === "rcon" ||
		entry.name === "sourcetv"
	) {
		return entry.name;
	}
	return "other";
}

/**
 * Whether the waker answers for an assignment's port. Never for a game
 * without a wake protocol (`wakeOnConnect: false`, the `generic` family):
 * the control plane does not assign those, and if one arrives anyway it
 * gets no socket and no reply.
 */
export const servesPort = (
	assignment: WakerAssignment,
	port: number,
	protocol: "tcp" | "udp"
): boolean =>
	GAMES[assignment.gameId].wakeOnConnect &&
	assignment.ports.some((p) => p.port === port && p.protocol === protocol);

/**
 * The reason a player is shown for a `disabled` assignment; undefined while
 * the server wakes on join (or when an older control plane sent none).
 * With starts paused the control plane sends every sleeping server as
 * disabled without a reason of its own: those show the pause text.
 */
export const sleepReasonOf = (
	assignment: WakerAssignment,
	startsPaused = false
): SleepReason | undefined => {
	if (assignment.state !== "disabled") {
		return;
	}
	return (
		assignment.disabledReason ?? (startsPaused ? "starts_paused" : undefined)
	);
};

/** Public game port of an assignment for a protocol (advertised in replies). */
export const gamePort = (
	assignment: WakerAssignment,
	protocol: "tcp" | "udp",
	fallback: number
): number =>
	GAMES[assignment.gameId].ports.find(
		(p) => p.name === "game" && p.protocol === protocol
	)?.port ?? fallback;
