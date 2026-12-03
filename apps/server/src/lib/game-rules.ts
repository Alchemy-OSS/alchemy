import {
	type ClientCapability,
	gameVisibleToClient,
} from "@alchemy/shared/api";
import { realVmBlocker } from "@alchemy/shared/game-templates";
import { type GameDefinition, getGame } from "@alchemy/shared/games";

import { currentClientCapabilities } from "./client-capabilities";
import { ApiHttpError, badRequest, conflict, notFound } from "./errors";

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
// Game templates: simulated only until the Security review
// ---------------------------------------------------------------------------

/** The provisioner driver of the simulated stack (`LocalDriver.name`). */
export const SIMULATED_STACK_DRIVER = "local";

/**
 * Why a game must not be deployed with the provisioner driver `driver`
 * (`ProvisionDriver.name`), or null when it may.
 *
 * Games from community templates (tier "community") run in our own runner
 * image from data that was imported from third parties. Until Security has
 * reviewed the runner, the template checks and the importer, they run only
 * in the simulated stack (driver "local", which starts a fake game and no
 * container). Every other driver, also one this code does not know, counts
 * as real VMs and refuses them. There is no switch to turn this off: letting
 * them onto real VMs after the review is a change of `realVmBlocker`
 * (`@alchemy/shared/game-templates`), which the sites and apps read too.
 *
 * A game whose image is still the placeholder of the runner image is
 * refused on real VMs whatever its tier: there is nothing to pull. An
 * unknown game id is not this rule's business (null).
 */
export function templateGameRefusal(
	gameId: string,
	driver: string
): string | null {
	const game = getGame(gameId);
	return game ? gameRefusal(game, driver) : null;
}

/** {@link templateGameRefusal} for a definition. */
export function gameRefusal(
	game: Pick<GameDefinition, "image" | "name" | "tier">,
	driver: string
): string | null {
	if (driver === SIMULATED_STACK_DRIVER) {
		return null;
	}
	switch (realVmBlocker(game)) {
		case "community":
			return `${game.name} is a community game. Community games run only in the simulated stack until the Security review is done.`;
		case "runner-image":
			return `${game.name} cannot run on a real VM yet: its runner image is not built (the catalog holds a placeholder).`;
		default:
			return null;
	}
}

/** 400 when {@link templateGameRefusal} gives a reason (create path). */
export function assertTemplateGameAllowed(
	gameId: string,
	driver: string
): void {
	const refusal = templateGameRefusal(gameId, driver);
	if (refusal) {
		throw badRequest(refusal);
	}
}

/** The catalog games a client can parse (see {@link serverVisibleToClient}). */
export function gamesForClient<T extends { id: string }>(
	games: readonly T[],
	capabilities: ReadonlySet<ClientCapability>
): T[] {
	return games.filter((game) => gameVisibleToClient(game.id, capabilities));
}
