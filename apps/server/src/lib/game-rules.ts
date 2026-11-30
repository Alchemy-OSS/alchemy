import {
	type ClientCapability,
	gameVisibleToClient,
} from "@alchemy/shared/api";
import { getGame } from "@alchemy/shared/games";

import { currentClientCapabilities } from "./client-capabilities";
import { ApiHttpError, conflict, notFound } from "./errors";

/**
 * More games: rules the control plane reads from the game definition
 * (family, console input, wake-on-connect) instead of comparing game ids,
 * and what a client from before the batch may see.
 */

export const NO_CONSOLE_INPUT_MESSAGE =
	"This game does not take console commands";

/** Whether the game reads console commands (unknown games: as before, yes). */
export function takesConsoleCommands(gameId: string): boolean {
	return getGame(gameId)?.consoleInput !== false;
}

/** 400 `unsupported` for a console command to a game that reads no stdin. */
export function assertConsoleInput(gameId: string): void {
	if (!takesConsoleCommands(gameId)) {
		throw new ApiHttpError(400, "unsupported", NO_CONSOLE_INPUT_MESSAGE);
	}
}

/**
 * Whether a sleeping server of the game can be woken by a player joining.
 * Only a game whose definition says no is excluded (an id this build does
 * not know keeps the behaviour of before).
 */
export function supportsWakeOnConnect(gameId: string): boolean {
	return getGame(gameId)?.wakeOnConnect !== false;
}

/** 409 `wake_unsupported` when the game has no wake protocol (a static IP still works). */
export const wakeUnsupported = () =>
	conflict(
		"Wake on connect is not available for this game. Start the server from the panel when you want to play.",
		"wake_unsupported"
	);

/**
 * Whether a server may reach the calling client: clients from before the
 * more-games batch (no `games-v8`) parse game ids strictly, so servers of
 * the newer games are left out for them.
 */
export function serverVisibleToClient(
	server: { gameId: string },
	capabilities: ReadonlySet<ClientCapability> = currentClientCapabilities()
): boolean {
	return gameVisibleToClient(server.gameId, capabilities);
}

/** 404 (like a stranger) when the calling client cannot parse the server's game. */
export function assertServerVisible(
	server: { gameId: string },
	capabilities: ReadonlySet<ClientCapability> = currentClientCapabilities()
): void {
	if (!serverVisibleToClient(server, capabilities)) {
		throw notFound("Server not found");
	}
}

/** The catalog games a client can parse (see {@link serverVisibleToClient}). */
export function gamesForClient<T extends { id: string }>(
	games: readonly T[],
	capabilities: ReadonlySet<ClientCapability>
): T[] {
	return games.filter((game) => gameVisibleToClient(game.id, capabilities));
}
