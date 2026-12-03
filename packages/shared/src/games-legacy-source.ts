import { CS2_QUICK_COMMANDS, TF2_QUICK_COMMANDS } from "./game-quick-commands";
import type { CoreGameId, GameDefinition } from "./games";
import { SOURCE_REGION_FIELDS } from "./source-regions";

/**
 * Counter-Strike 2 and Team Fortress 2, the two Source games among the four
 * games Alchemy started with. The Source games of the more-games batch are
 * in `./games-more`.
 *
 * This file imports only types from `./games` (which spreads
 * {@link LEGACY_SOURCE_GAMES} into `GAMES`), so there is no import cycle at
 * run time.
 */
export const LEGACY_SOURCE_GAMES: Record<
	Extract<CoreGameId, "cs2" | "tf2">,
	GameDefinition
> = {
	cs2: {
		configFiles: [
			{ label: "server.cfg", path: "game/csgo/cfg/server.cfg" },
			{
				label: "Competitive overrides",
				path: "game/csgo/cfg/gamemode_competitive_server.cfg",
			},
		],
		consoleInput: true,
		dataMountPath: "/home/steam/cs2-dedicated",
		description:
			"Competitive, casual, deathmatch or workshop maps with full cfg access.",
		docsUrl:
			"https://developer.valvesoftware.com/wiki/Counter-Strike_2/Dedicated_Servers",
		env: { CS2_PORT: "27015", TV_PORT: "27020" },
		family: "source",
		fileOwner: "1000:1000",
		firstBootMinutes: 30,
		id: "cs2",
		image:
			"joedwards32/cs2@sha256:b902f6f434204b0c8749a1dcc6e6242159a90fd71411f6e61431a1d687ca496d",
		imageTag: "joedwards32/cs2:latest",
		installSizeGb: 60,
		minMemoryMb: 4096,
		name: "Counter-Strike 2",
		ports: [
			{ name: "game", port: 27_015, protocol: "udp", public: true },
			{ name: "rcon", port: 27_015, protocol: "tcp", public: true },
			{ name: "sourcetv", port: 27_020, protocol: "udp", public: true },
		],
		query: "a2s",
		quickCommands: CS2_QUICK_COMMANDS,
		recommendedPlan: "blaze",
		shortName: "CS2",
		sourceInfo: { description: "Counter-Strike 2", folder: "csgo" },
		startedPattern: "GC Connection established|Host activate",
		steamAppId: 730,
		stopCommand: "quit",
		variables: [
			{
				default: "Alchemy CS2",
				key: "CS2_SERVERNAME",
				label: "Server name",
				requiresRestart: true,
				role: "server-name",
				type: "string",
				userEditable: true,
			},
			{
				default: "de_dust2",
				key: "CS2_STARTMAP",
				label: "Start map",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "competitive",
				key: "CS2_GAMEALIAS",
				label: "Game mode",
				options: ["competitive", "casual", "deathmatch", "wingman", "custom"],
				requiresRestart: true,
				type: "enum",
				userEditable: true,
			},
			{
				default: "10",
				key: "CS2_MAXPLAYERS",
				label: "Max players",
				requiresRestart: true,
				role: "max-players",
				type: "number",
				userEditable: true,
			},
			{
				default: "",
				generate: "random32",
				key: "CS2_RCONPW",
				label: "RCON password",
				requiresRestart: true,
				role: "rcon-password",
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				key: "CS2_PW",
				label: "Join password",
				requiresRestart: true,
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Game Server Login Token (app 730). Without it the server is LAN-only: nobody can join over the internet.",
				key: "SRCDS_TOKEN",
				label: "Steam GSLT",
				requiredForPublicPlay: true,
				requiresRestart: true,
				role: "gslt",
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Steam Workshop map id loaded on start (overrides Start map). joedwards32/cs2: CS2_HOST_WORKSHOP_MAP.",
				group: "workshop",
				key: "CS2_HOST_WORKSHOP_MAP",
				label: "Workshop map ID",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Steam Workshop collection id to download; switch maps with ds_workshop_listmaps / ds_workshop_changelevel.",
				group: "workshop",
				key: "CS2_HOST_WORKSHOP_COLLECTION",
				label: "Workshop collection ID",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
		],
		wakeOnConnect: true,
	},
	tf2: {
		configFiles: [
			{ label: "server.cfg", path: "tf/cfg/server.cfg" },
			{ label: "Map cycle", path: "tf/cfg/mapcycle.txt" },
			{ label: "MOTD", path: "tf/cfg/motd.txt" },
		],
		consoleInput: true,
		dataMountPath: "/home/steam/tf-dedicated",
		description: "Dedicated SRCDS with SourceMod-ready file access and RCON.",
		docsUrl: "https://developer.valvesoftware.com/wiki/Source_Dedicated_Server",
		env: { SRCDS_PORT: "27015", SRCDS_TV_PORT: "27020" },
		family: "source",
		fileOwner: "1000:1000",
		firstBootMinutes: 12,
		id: "tf2",
		image:
			"cm2network/tf2@sha256:39c03ecbee022350a13aec49c7948263c00b5a0d5874b72faf0f4193de863e7b",
		imageTag: "cm2network/tf2:latest",
		installSizeGb: 12,
		minMemoryMb: 2048,
		name: "Team Fortress 2",
		ports: [
			{ name: "game", port: 27_015, protocol: "udp", public: true },
			{ name: "rcon", port: 27_015, protocol: "tcp", public: true },
			{ name: "sourcetv", port: 27_020, protocol: "udp", public: true },
		],
		query: "a2s",
		quickCommands: TF2_QUICK_COMMANDS,
		recommendedPlan: "ember",
		shortName: "TF2",
		sourceInfo: { description: "Team Fortress", folder: "tf" },
		startedPattern:
			"VAC secure mode is activated|Connection to Steam servers successful",
		steamAppId: 440,
		stopCommand: "quit",
		variables: [
			{
				default: "Alchemy TF2",
				key: "SRCDS_HOSTNAME",
				label: "Server name",
				requiresRestart: true,
				role: "server-name",
				type: "string",
				userEditable: true,
			},
			{
				default: "ctf_2fort",
				key: "SRCDS_STARTMAP",
				label: "Start map",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "24",
				key: "SRCDS_MAXPLAYERS",
				label: "Max players",
				requiresRestart: true,
				role: "max-players",
				type: "number",
				userEditable: true,
			},
			{
				default: "3",
				key: "SRCDS_REGION",
				requiresRestart: true,
				userEditable: true,
				...SOURCE_REGION_FIELDS,
			},
			{
				default: "",
				generate: "random32",
				key: "SRCDS_RCONPW",
				label: "RCON password",
				requiresRestart: true,
				role: "rcon-password",
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				forceEmpty: true,
				key: "SRCDS_PW",
				label: "Join password",
				requiresRestart: true,
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Game Server Login Token from steamcommunity.com/dev/managegameservers (app 440)",
				key: "SRCDS_TOKEN",
				label: "Steam GSLT",
				requiresRestart: true,
				role: "gslt",
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				description:
					'Steam Web API key (steamcommunity.com/dev/apikey), required for Workshop maps. Then set Start map to "workshop/<id>".',
				group: "workshop",
				key: "SRCDS_WORKSHOP_AUTHKEY",
				label: "Workshop API key",
				requiresRestart: true,
				type: "secret",
				userEditable: true,
			},
		],
		wakeOnConnect: true,
	},
};
