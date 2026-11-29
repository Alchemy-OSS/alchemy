import type { GameId } from "../games";
import { CS2_SERVER_CFG } from "./cs2";
import { BEDROCK_SERVER_PROPERTIES } from "./minecraft-bedrock";
import { JAVA_SERVER_PROPERTIES } from "./minecraft-java";
import { TF2_SERVER_CFG } from "./tf2";
import type { ConfigFormSchema } from "./types";

/**
 * Which files of which game open as a form. Import the other parts from
 * their own modules: `./parse` (reader and writer), `./values` (checks),
 * `./types`, and the schema modules.
 */

/** A config file the panel can show as a form. */
export interface ConfigFormMatch {
	/**
	 * The game image writes this file again on every start, so edits are
	 * lost. `lastingPath` is the file to put lasting changes in.
	 */
	replacedOnStart?: { lastingLabel: string; lastingPath: string };
	schema: ConfigFormSchema;
}

/** CS2 per-mode override files, read after the mode's own settings. */
const CS2_MODE_OVERRIDES = /^game\/csgo\/cfg\/gamemode_[a-z0-9]+_server\.cfg$/;
const CS2_LASTING = "game/csgo/cfg/gamemode_competitive_server.cfg";

/** Every schema, for tests and tools. */
export const CONFIG_FORM_SCHEMAS: ConfigFormSchema[] = [
	JAVA_SERVER_PROPERTIES,
	BEDROCK_SERVER_PROPERTIES,
	CS2_SERVER_CFG,
	TF2_SERVER_CFG,
];

/**
 * The form for a file of a game, or null to use the text editor.
 * `path` is relative to the server's data folder, without a leading slash.
 */
export function configFormFor(
	gameId: GameId,
	path: string
): ConfigFormMatch | null {
	switch (gameId) {
		case "minecraft-java":
			return path === "server.properties"
				? { schema: JAVA_SERVER_PROPERTIES }
				: null;
		case "minecraft-bedrock":
			return path === "server.properties"
				? { schema: BEDROCK_SERVER_PROPERTIES }
				: null;
		case "cs2":
			if (path === "game/csgo/cfg/server.cfg") {
				// joedwards32/cs2 copies its own server.cfg over this file on
				// every start (steamrt4/etc/entry.sh); its README says to put
				// your own settings in gamemode_competitive_server.cfg.
				return {
					replacedOnStart: {
						lastingLabel: "Competitive overrides",
						lastingPath: CS2_LASTING,
					},
					schema: CS2_SERVER_CFG,
				};
			}
			return CS2_MODE_OVERRIDES.test(path) ? { schema: CS2_SERVER_CFG } : null;
		case "tf2":
			return path === "tf/cfg/server.cfg" ? { schema: TF2_SERVER_CFG } : null;
		default:
			return null;
	}
}
