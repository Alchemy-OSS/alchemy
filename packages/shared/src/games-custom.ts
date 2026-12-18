import { z } from "zod";

import {
	STEAM_RUNNER_DATA_PATH,
	STEAM_RUNNER_ENV,
	STEAM_RUNNER_FILE_OWNER,
	STEAM_RUNNER_IMAGE,
	STEAM_RUNNER_IMAGE_TAG,
} from "./game-template-runner";
import type { GameDefinition } from "./games";

/**
 * Bring your own game: one game of the registry whose Steam app, start
 * command and stop signal are startup variables of the server, set by the
 * customer, instead of fields of a definition.
 *
 * It runs in the steam runner like every template game of kind `steam`
 * (`infra/images/steam-runner`): uid 1000, no capability, SteamCMD with an
 * anonymous login, and the start command started with `exec`, never by a
 * shell (`./start-command`). Its ports are UDP 27015 (game) and 27016
 * (query), the port set of a shared Firewall that exists already, so it
 * takes none of Hetzner's 50; more ports come from the panel's extra ports.
 *
 * It is not on the passed list: no catalog, marketing page or sitemap lists
 * it. The deploy wizard offers it under the games, and the API creates it
 * (`isCreatableGame` of `./game-tier`).
 *
 * Like `games-scripted.ts`, this file imports only types from `./games`.
 */

/** Never reorder or remove ids. */
export const CustomGameIdSchema = z.enum(["custom-steam"]);
export type CustomGameId = z.infer<typeof CustomGameIdSchema>;

/** The id of the bring-your-own Steam game. */
export const CUSTOM_STEAM_GAME_ID: CustomGameId = "custom-steam";

/** Whether `id` is the bring-your-own game. */
export function isCustomGameId(id: string): id is CustomGameId {
	return CustomGameIdSchema.safeParse(id).success;
}

/** A folder below the server folder, as the runner accepts it. */
const FOLDER_PATTERN =
	"^[A-Za-z0-9_+-][A-Za-z0-9_.+-]{0,63}(?:/[A-Za-z0-9_+-][A-Za-z0-9_.+-]{0,63}){0,7}$";

export const CUSTOM_GAMES: Record<CustomGameId, GameDefinition> = {
	"custom-steam": {
		// The runner is never root and needs no capability.
		capAdd: [],
		configFiles: [],
		consoleInput: true,
		dataMountPath: STEAM_RUNNER_DATA_PATH,
		description:
			"Any Linux dedicated server on Steam that downloads without a Steam account, started with your own command.",
		env: { [STEAM_RUNNER_ENV.platform]: "linux" },
		family: "generic",
		fileOwner: STEAM_RUNNER_FILE_OWNER,
		firstBootMinutes: 30,
		id: "custom-steam",
		image: STEAM_RUNNER_IMAGE,
		imageTag: STEAM_RUNNER_IMAGE_TAG,
		installSizeGb: 10,
		joinHint:
			"Join with this address from the game's server browser or its connect box. The game port is 27015 (UDP).",
		minMemoryMb: 2048,
		name: "Custom Steam game",
		ports: [
			{ name: "game", port: 27_015, protocol: "udp", public: true },
			{ name: "query", port: 27_016, protocol: "udp", public: true },
		],
		query: "none",
		quickCommands: [],
		recommendedPlan: "ember",
		shortName: "Custom",
		// No text marks every game as started: the agent counts it as
		// running a few minutes after the start.
		startedPattern: "",
		stopCommand: "",
		stopTimeoutSeconds: 30,
		tier: "community",
		variables: [
			{
				default: "",
				description:
					"The app id of the dedicated server on Steam, for example 232250 for the Team Fortress 2 server. It must download without a Steam account.",
				key: STEAM_RUNNER_ENV.appId,
				label: "Steam app id",
				pattern: "^[1-9][0-9]{0,9}$",
				patternMessage: "Use the app id, digits only",
				required: true,
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description:
					"The program in the server folder and its arguments, for example ./srcds_run -game tf -port {{PORT_game}}. {{PORT_game}}, {{PORT_query}}, {{MEMORY_MB}} and {{HEAP_MB}} are filled in. No shell runs it, so ; | & $ and redirects are refused.",
				key: STEAM_RUNNER_ENV.launch,
				label: "Start command",
				launchLine: true,
				required: true,
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "TERM",
				description:
					"How the server is told to stop. Pick Ctrl+C for a game that saves when it gets Ctrl+C.",
				key: STEAM_RUNNER_ENV.stopSignal,
				label: "Stop signal",
				optionLabels: { INT: "Ctrl+C (SIGINT)", TERM: "Terminate (SIGTERM)" },
				options: ["TERM", "INT"],
				requiresRestart: true,
				type: "enum",
				userEditable: true,
			},
			{
				default: "",
				description:
					"A folder inside the server folder to start in, when the game must start from there. Empty starts in the server folder.",
				key: STEAM_RUNNER_ENV.workdir,
				label: "Start folder",
				pattern: FOLDER_PATTERN,
				patternMessage:
					"Use a folder path inside the server folder, like bin/linux64, without . or .. parts",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "false",
				description:
					"Starts a virtual screen for servers that do not start without one, such as many Unity servers.",
				envValues: { false: "", true: "virtual" },
				key: STEAM_RUNNER_ENV.display,
				label: "Virtual display",
				requiresRestart: true,
				type: "boolean",
				userEditable: true,
			},
		],
		wakeOnConnect: false,
	},
};
