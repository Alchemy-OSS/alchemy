import {
	type ClientCapability,
	gameVisibleToClient,
} from "@alchemy/shared/api";
import { isPlaceholderImage } from "@alchemy/shared/game-template-runner";
import { isCreatableGame } from "@alchemy/shared/game-tier";
import { type GameDefinition, getGame } from "@alchemy/shared/games";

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

// ---------------------------------------------------------------------------
// Which games take new servers and run on real VMs
// ---------------------------------------------------------------------------

/** Error code of a new server for a game that is not offered. */
export const GAME_NOT_OFFERED = "game_not_offered";

/**
 * The game of a new server (create, extra server, complimentary server).
 * A game the registry knows that customers may not create (neither on the
 * passed list of `@alchemy/shared/games-passed` nor "bring your own game"),
 * such as a template game whose boot test has not passed yet, is refused with 400 `game_not_offered`. An unknown id gives `undefined`, so
 * the caller answers as before.
 */
export function gameForNewServer(gameId: string): GameDefinition | undefined {
	const game = getGame(gameId);
	if (game && !isCreatableGame(game.id)) {
		throw new ApiHttpError(
			400,
			GAME_NOT_OFFERED,
			`${game.name} is not offered yet. New servers can be created only for the games listed in the catalog.`
		);
	}
	return game;
}

/** The provisioner driver of the simulated stack (`LocalDriver.name`). */
export const SIMULATED_STACK_DRIVER = "local";

/**
 * Why the game of `gameId` must not start on a VM of the provisioner
 * driver `driver` (`ProvisionDriver.name`), or null when it may.
 *
 * Every driver but the simulated stack's starts real VMs. They run only the
 * games customers may create (the passed list and "bring your own game"),
 * and never a game whose image is still the
 * placeholder of the runner image (there is nothing to pull). An unknown
 * game id is not this rule's business (null).
 */
export function realVmRefusal(gameId: string, driver: string): string | null {
	const game = getGame(gameId);
	if (!game || driver === SIMULATED_STACK_DRIVER) {
		return null;
	}
	if (!isCreatableGame(game.id)) {
		return `${game.name} is not offered yet, so it does not run on real VMs.`;
	}
	if (isPlaceholderImage(game.image)) {
		return `${game.name} cannot run on a real VM: its runner image is not published (the catalog holds a placeholder).`;
	}
	return null;
}

/** The catalog games a client can parse (see {@link serverVisibleToClient}). */
export function gamesForClient<T extends { id: string }>(
	games: readonly T[],
	capabilities: ReadonlySet<ClientCapability>
): T[] {
	return games.filter((game) => gameVisibleToClient(game.id, capabilities));
}
