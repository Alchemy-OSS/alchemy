import type { GameId } from "@alchemy/shared/games";

import type { ConsoleCommandSpec } from "./console-command-spec";
import {
	MINECRAFT_BEDROCK,
	MINECRAFT_JAVA,
} from "./console-commands-minecraft";
import { CS2, TF2 } from "./console-commands-source";

/**
 * The commands console autocomplete knows for a game, each with a one-line
 * hint. A game adds its commands by returning a list from here.
 */
export function consoleCommands(gameId: GameId): readonly ConsoleCommandSpec[] {
	switch (gameId) {
		case "minecraft-java":
			return MINECRAFT_JAVA;
		case "minecraft-bedrock":
			return MINECRAFT_BEDROCK;
		case "cs2":
			return CS2;
		case "tf2":
			return TF2;
		default:
			return [];
	}
}
