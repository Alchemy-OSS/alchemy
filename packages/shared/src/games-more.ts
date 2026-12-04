import {
	SOURCE_QUICK_COMMANDS,
	TERRARIA_QUICK_COMMANDS,
} from "./game-quick-commands";
import type { GameDefinition, GameId, LegacyGameId } from "./games";
import { SOURCE_REGION_FIELDS } from "./source-regions";

/**
 * The games added by the more-games batch. All are `beta: true`: the
 * definitions are built from the images' documentation (fact sheets of
 * 2026-11-27) and have not run on a real VM yet.
 *
 * Rules every definition here follows:
 *
 * - The image is pinned by digest; `imageTag` is the tag the digest was
 *   read from.
 * - RCON, REST and other admin ports are `public: false` (published on the
 *   VM's loopback only).
 * - A password the image would otherwise leave empty or at a known default
 *   is `generate: "random32"`.
 * - Ports are fixed by static env, because the VM publishes each port 1:1.
 * - No extra Linux capability: the defaults are enough for every image.
 *
 * This file imports only types from `./games` (which spreads
 * {@link MORE_GAMES} into `GAMES`), so there is no import cycle at run time.
 */

/** One server name without characters a config file or a shell word could trip on. */
const FILE_NAME_PATTERN = "^[A-Za-z0-9_-]+$";
const FILE_NAME_MESSAGE = "Use only letters, digits, - and _";

/** A password the image writes into a URL or a config line. */
const PLAIN_SECRET_PATTERN = "^[A-Za-z0-9_][A-Za-z0-9_.-]*$";
const PLAIN_SECRET_MESSAGE =
	"Use only letters, digits, _ . and -, and do not start with . or -";

/** Palworld's settings compiler refuses double quotes. */
const NO_DOUBLE_QUOTE_PATTERN = '^[^"]*$';
const NO_DOUBLE_QUOTE_MESSAGE = "Must not contain double quotes";

export const MORE_GAMES: Record<
	Exclude<GameId, LegacyGameId>,
	GameDefinition
> = {
	gmod: {
		beta: true,
		configFiles: [{ label: "server.cfg", path: "garrysmod/cfg/server.cfg" }],
		consoleInput: true,
		dataMountPath: "/home/gmod/server",
		description:
			"Sandbox, TTT, DarkRP or any gamemode, with Workshop collections and full file access.",
		docsUrl: "https://wiki.facepunch.com/gmod/Downloading_a_Dedicated_Server",
		// PRODUCTION=1: no gdb between stdin and the server. AUTOUPDATE=0: the
		// image already updates the game on every start.
		env: { AUTOUPDATE: "0", PORT: "27015", PRODUCTION: "1" },
		// The image declares a VOLUME at this path. Without the mount Docker
		// puts an anonymous volume there and the folder resets on recreate.
		extraMounts: [
			{
				source: "garrysmod/data",
				target: "/home/gmod/server/garrysmod/data",
			},
		],
		family: "source",
		fileOwner: "1000:1000",
		firstBootMinutes: 10,
		id: "gmod",
		image:
			"ceifa/garrysmod@sha256:23734454bdb33b28b2c52ade98388cb2fc5b6a049599bbcf4e342dd706a4d675",
		imageTag: "ceifa/garrysmod:debian-post",
		installSizeGb: 6.5,
		minMemoryMb: 1024,
		name: "Garry's Mod",
		ports: [
			{ name: "game", port: 27_015, protocol: "udp", public: true },
			{ name: "rcon", port: 27_015, protocol: "tcp", public: false },
		],
		query: "a2s",
		quickCommands: SOURCE_QUICK_COMMANDS,
		recommendedPlan: "spark",
		shortName: "GMod",
		sourceInfo: { description: "Garry's Mod", folder: "garrysmod" },
		startedPattern:
			"VAC secure mode is activated|gameserver Steam ID|Connection to Steam servers successful",
		steamAppId: 4000,
		stopCommand: "quit",
		variables: [
			{
				default: "Alchemy GMod",
				key: "NAME",
				label: "Server name",
				requiresRestart: true,
				role: "server-name",
				type: "string",
				userEditable: true,
			},
			{
				default: "gm_construct",
				key: "MAP",
				label: "Start map",
				pattern: FILE_NAME_PATTERN,
				patternMessage: FILE_NAME_MESSAGE,
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "16",
				integer: true,
				key: "MAXPLAYERS",
				label: "Max players",
				min: 1,
				requiresRestart: true,
				role: "max-players",
				type: "number",
				userEditable: true,
			},
			{
				default: "sandbox",
				description:
					"Folder name of the gamemode, for example sandbox, terrortown or darkrp. It must be in garrysmod/gamemodes or in your Workshop collection.",
				key: "GAMEMODE",
				label: "Gamemode",
				pattern: FILE_NAME_PATTERN,
				patternMessage: FILE_NAME_MESSAGE,
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				generate: "random32",
				key: "RCON_PASSWORD",
				label: "RCON password",
				launchArg: { env: "ARGS", flag: "+rcon_password" },
				requiresRestart: true,
				role: "rcon-password",
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				key: "SERVER_PASSWORD",
				label: "Join password",
				launchArg: { env: "ARGS", flag: "+sv_password" },
				requiresRestart: true,
				type: "secret",
				userEditable: true,
			},
			{
				default: "255",
				key: "REGION",
				launchArg: { env: "ARGS", flag: "+sv_region" },
				requiresRestart: true,
				userEditable: true,
				...SOURCE_REGION_FIELDS,
			},
			{
				default: "",
				description:
					"Game Server Login Token from steamcommunity.com/dev/managegameservers (app 4000). Optional: players can join without it, but the server ranks lower in the server browser.",
				key: "GSLT",
				label: "Steam GSLT",
				requiresRestart: true,
				role: "gslt",
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Steam Workshop collection id. The server downloads and mounts the collection on start.",
				group: "workshop",
				key: "WORKSHOP_COLLECTION",
				label: "Workshop collection ID",
				launchArg: { env: "ARGS", flag: "+host_workshop_collection" },
				pattern: "^[0-9]+$",
				patternMessage: "Use the numeric id of the collection",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Steam Web API key (steamcommunity.com/dev/apikey). Most Workshop collections load without it.",
				group: "workshop",
				key: "AUTHKEY",
				label: "Steam Web API key",
				requiresRestart: true,
				type: "secret",
				userEditable: true,
			},
		],
		wakeOnConnect: true,
	},
	l4d2: {
		beta: true,
		// server.cfg is outside the data mount: it is set by the startup
		// variables and resets on recreate.
		configFiles: [],
		consoleInput: true,
		dataMountPath: "/addons",
		description:
			"Co-op, versus, survival and scavenge with SourceMod-ready addons and custom campaigns.",
		docsUrl: "https://github.com/Left4DevOps/l4d2-docker",
		// -norestart: without it srcds_run starts the server again after
		// `quit` and the stop ends in a kill. Customers cannot change it.
		env: { EXTRA_ARGS: "-norestart", PORT: "27015" },
		family: "source",
		fileOwner: "1000:1000",
		firstBootMinutes: 10,
		id: "l4d2",
		image:
			"left4devops/l4d2@sha256:66af49bae4f6a615393001078330196f565e9c8bd1d0eacdaf73cd923b3572c3",
		imageTag: "left4devops/l4d2:latest",
		installSizeGb: 5.3,
		minMemoryMb: 1024,
		name: "Left 4 Dead 2",
		ports: [
			{ name: "game", port: 27_015, protocol: "udp", public: true },
			{ name: "rcon", port: 27_015, protocol: "tcp", public: false },
		],
		query: "a2s",
		quickCommands: SOURCE_QUICK_COMMANDS,
		recommendedPlan: "spark",
		shortName: "L4D2",
		sourceInfo: { description: "Left 4 Dead 2", folder: "left4dead2" },
		// srcds block-buffers stdout without a TTY, so the Steam lines come late;
		// the stderr breakpad line for app 550 comes once the first map is up.
		startedPattern:
			"Setting breakpad minidump AppID = 550$|VAC secure mode is activated|Connection to Steam servers successful",
		steamAppId: 550,
		stopCommand: "quit",
		variables: [
			{
				default: "Alchemy L4D2",
				key: "HOSTNAME",
				label: "Server name",
				requiresRestart: true,
				role: "server-name",
				type: "string",
				userEditable: true,
			},
			{
				default: "c14m1_junkyard",
				description: "First map, for example c1m1_hotel.",
				key: "DEFAULT_MAP",
				label: "Start map",
				pattern: FILE_NAME_PATTERN,
				patternMessage: FILE_NAME_MESSAGE,
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "coop",
				description: "Mode of the first map. Lobbies can change it.",
				key: "DEFAULT_MODE",
				label: "Game mode",
				options: ["coop", "realism", "survival", "versus", "scavenge"],
				requiresRestart: true,
				type: "enum",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Modes players may pick, separated by commas, for example coop,versus. Empty allows every mode.",
				key: "GAME_TYPES",
				label: "Allowed modes",
				pattern: "^[a-z0-9_]+(,[a-z0-9_]+)*$",
				patternMessage: "Use mode names separated by commas, without spaces",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "255",
				key: "REGION",
				requiresRestart: true,
				userEditable: true,
				...SOURCE_REGION_FIELDS,
			},
			{
				default: "",
				generate: "random32",
				key: "RCON_PASSWORD",
				label: "RCON password",
				requiresRestart: true,
				role: "rcon-password",
				type: "secret",
				userEditable: true,
			},
			{
				default: "0",
				description:
					"Numeric id of a Steam group whose members find the server in their lobby list. 0 for none.",
				integer: true,
				key: "STEAM_GROUP",
				label: "Steam group ID",
				min: 0,
				requiresRestart: true,
				type: "number",
				userEditable: true,
			},
			{
				default: "false",
				description: "Only members of the Steam group can start a game here.",
				// The image turns the switch on for any non-empty value.
				envValues: { false: "", true: "1" },
				key: "STEAM_GROUP_EXCLUSIVE",
				label: "Steam group members only",
				requiresRestart: true,
				type: "boolean",
				userEditable: true,
			},
		],
		wakeOnConnect: true,
	},
	palworld: {
		beta: true,
		// PalWorldSettings.ini is rewritten from the startup variables on
		// every start, so it is not offered as an editable file.
		configFiles: [],
		consoleInput: false,
		dataMountPath: "/palworld",
		description:
			"Catch, build and fight with friends on your own Palworld world.",
		docsUrl: "https://github.com/thijsvanloef/palworld-server-docker",
		// The REST API stays on: the image's own save-on-stop uses it on
		// localhost with the admin password.
		env: {
			AUTO_PAUSE_ENABLED: "false",
			AUTO_REBOOT_ENABLED: "false",
			AUTO_UPDATE_ENABLED: "false",
			BACKUP_ENABLED: "true",
			DELETE_OLD_BACKUPS: "true",
			DISABLE_GENERATE_SETTINGS: "false",
			ENABLE_PLAYER_LOGGING: "true",
			OLD_BACKUP_DAYS: "7",
			PGID: "1000",
			PORT: "8211",
			PUID: "1000",
			QUERY_PORT: "27015",
			RCON_ENABLED: "false",
			REST_API_ENABLED: "true",
			REST_API_PORT: "8212",
			UPDATE_ON_BOOT: "true",
		},
		family: "generic",
		fileOwner: "1000:1000",
		firstBootMinutes: 10,
		id: "palworld",
		image:
			"thijsvanloef/palworld-server-docker@sha256:86fc7470949f6fcc931cb6443f61facc79bacc09e3f40d46e628d9e1ef6e56cd",
		imageTag: "thijsvanloef/palworld-server-docker:latest",
		installSizeGb: 6,
		joinHint:
			"In Palworld, choose Join Multiplayer Game and type the address into the box at the bottom.",
		// The image asks for a 16 GB machine. The 16 GB plan gives the game
		// 15616 MB, so 15 GB makes it the smallest plan that fits.
		minMemoryMb: 15_360,
		name: "Palworld",
		ports: [
			{ name: "game", port: 8211, protocol: "udp", public: true },
			{ name: "query", port: 27_015, protocol: "udp", public: true },
			{ name: "rest", port: 8212, protocol: "tcp", public: false },
			{ name: "rcon", port: 25_575, protocol: "tcp", public: false },
		],
		query: "none",
		quickCommands: [],
		recommendedPlan: "blaze",
		shortName: "Palworld",
		startedPattern: String.raw`Running Palworld dedicated server on :\d+`,
		steamAppId: 1_623_730,
		stopCommand: "",
		stopTimeoutSeconds: 120,
		variables: [
			{
				default: "Alchemy Palworld",
				key: "SERVER_NAME",
				label: "Server name",
				pattern: NO_DOUBLE_QUOTE_PATTERN,
				patternMessage: NO_DOUBLE_QUOTE_MESSAGE,
				requiresRestart: true,
				role: "server-name",
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				key: "SERVER_DESCRIPTION",
				label: "Description",
				pattern: NO_DOUBLE_QUOTE_PATTERN,
				patternMessage: NO_DOUBLE_QUOTE_MESSAGE,
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "16",
				integer: true,
				key: "PLAYERS",
				label: "Max players",
				max: 32,
				min: 1,
				requiresRestart: true,
				role: "max-players",
				type: "number",
				userEditable: true,
			},
			{
				default: "",
				description: "Players need it to join. Empty means anyone can join.",
				key: "SERVER_PASSWORD",
				label: "Join password",
				pattern: PLAIN_SECRET_PATTERN,
				patternMessage: PLAIN_SECRET_MESSAGE,
				requiresRestart: true,
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Password for admin commands in the game. The server also uses it to save the world when it stops.",
				generate: "random32",
				key: "ADMIN_PASSWORD",
				label: "Admin password",
				pattern: PLAIN_SECRET_PATTERN,
				patternMessage: PLAIN_SECRET_MESSAGE,
				requiresRestart: true,
				type: "secret",
				userEditable: true,
			},
			{
				default: "false",
				description: "Shows the server in the community server list.",
				key: "COMMUNITY",
				label: "List in community servers",
				requiresRestart: true,
				type: "boolean",
				userEditable: true,
			},
			{
				default: "",
				description: "Experience multiplier. Empty keeps the game's own value.",
				key: "EXP_RATE",
				label: "Experience rate",
				min: 0,
				requiresRestart: true,
				type: "number",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Capture rate multiplier. Empty keeps the game's own value.",
				key: "PAL_CAPTURE_RATE",
				label: "Capture rate",
				min: 0,
				requiresRestart: true,
				type: "number",
				userEditable: true,
			},
			{
				default: "",
				description: "Pal spawn multiplier. Empty keeps the game's own value.",
				key: "PAL_SPAWN_NUM_RATE",
				label: "Pal spawn rate",
				min: 0,
				requiresRestart: true,
				type: "number",
				userEditable: true,
			},
		],
		wakeOnConnect: false,
	},
	"project-zomboid": {
		beta: true,
		configFiles: [
			{ label: "Server options", path: "Server/servertest.ini" },
			{ label: "Sandbox rules", path: "Server/servertest_SandboxVars.lua" },
			{ label: "Spawn regions", path: "Server/servertest_spawnregions.lua" },
		],
		consoleInput: false,
		dataMountPath: "/home/steam/Zomboid",
		description:
			"Survive the zombie apocalypse together, with Workshop mods and your own sandbox rules.",
		docsUrl: "https://github.com/Danixu/project-zomboid-server-docker",
		// SERVERNAME names the save and the files above; changing it would
		// start a new world, so it is fixed. The JVM heap stays under the
		// container's memory limit. sqlite-jdbc unpacks its native library to
		// /tmp, a noexec tmpfs in the container, so it uses the game folder.
		env: {
			JAVA_TOOL_OPTIONS: "-Dorg.sqlite.tmpdir=/home/steam/pz-dedicated",
			MEMORY: "{{HEAP_MB}}m",
			PORT: "16261",
			SERVERNAME: "servertest",
			STEAMVAC: "true",
			UDPPORT: "16262",
		},
		family: "generic",
		fileOwner: "1000:1000",
		firstBootMinutes: 7,
		id: "project-zomboid",
		image:
			"danixu86/project-zomboid-dedicated-server@sha256:f86d62f0455a67950a96042580d12d1bdb3acbd8ca2b027ed6794619dbd73833",
		imageTag: "danixu86/project-zomboid-dedicated-server:latest",
		installSizeGb: 2.5,
		joinHint:
			"In Project Zomboid, choose Join, then enter the address, the port and an account name of your choice.",
		minMemoryMb: 4096,
		name: "Project Zomboid",
		ports: [
			{ name: "game", port: 16_261, protocol: "udp", public: true },
			{ name: "direct", port: 16_262, protocol: "udp", public: true },
			{ name: "rcon", port: 27_015, protocol: "tcp", public: false },
		],
		query: "a2s",
		queryPort: 16_261,
		quickCommands: [],
		recommendedPlan: "ember",
		shortName: "Zomboid",
		startedPattern: "SERVER STARTED",
		steamAppId: 108_600,
		stopCommand: "",
		stopTimeoutSeconds: 120,
		variables: [
			{
				default: "Alchemy Zomboid",
				key: "DISPLAYNAME",
				label: "Server name",
				pattern: String.raw`^[\p{L}\p{N} _.,!()\[\]:+#@-]*$`,
				patternMessage:
					"Use letters, digits, spaces and _ . , ! ( ) [ ] : + # @ - only",
				requiresRestart: true,
				role: "server-name",
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Password of the admin account (user name admin). The server prints it in the console on every start.",
				generate: "random32",
				key: "ADMINPASSWORD",
				label: "Admin password",
				pattern: PLAIN_SECRET_PATTERN,
				patternMessage: PLAIN_SECRET_MESSAGE,
				requiresRestart: true,
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				description: "Players need it to join. Empty means anyone can join.",
				key: "PASSWORD",
				label: "Join password",
				pattern: PLAIN_SECRET_PATTERN,
				patternMessage: PLAIN_SECRET_MESSAGE,
				requiresRestart: true,
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				generate: "random32",
				key: "RCONPASSWORD",
				label: "RCON password",
				pattern: PLAIN_SECRET_PATTERN,
				patternMessage: PLAIN_SECRET_MESSAGE,
				requiresRestart: true,
				role: "rcon-password",
				type: "secret",
				userEditable: true,
			},
			{
				default: "false",
				description: "Shows the server in the public server list.",
				key: "PUBLIC",
				label: "List in server browser",
				requiresRestart: true,
				type: "boolean",
				userEditable: true,
			},
			{
				default: "Apocalypse",
				description:
					"Sandbox preset of a new world. It is used only while the world does not exist yet.",
				key: "SERVERPRESET",
				label: "Sandbox preset",
				options: [
					"Apocalypse",
					"Beginner",
					"Builder",
					"FirstWeek",
					"SixMonthsLater",
					"Survival",
					"Survivor",
				],
				requiresRestart: true,
				type: "enum",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Steam Workshop item ids, separated by ; without spaces. Mods are installed on the start after the next one.",
				group: "workshop",
				key: "WORKSHOP_IDS",
				label: "Workshop item IDs",
				pattern: "^[0-9]+(;[0-9]+)*$",
				patternMessage: "Use numeric ids separated by ;",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Mod ids to load, separated by ; without spaces. Build 42 needs a backslash before each id.",
				group: "workshop",
				key: "MOD_IDS",
				label: "Mod IDs",
				pattern: String.raw`^[A-Za-z0-9_.\\-]+(;[A-Za-z0-9_.\\-]+)*$`,
				patternMessage: "Use mod ids separated by ;",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
		],
		wakeOnConnect: false,
	},
	rust: {
		beta: true,
		configFiles: [
			{ label: "server.cfg", path: "server/server/cfg/server.cfg" },
			{ label: "Owners and moderators", path: "server/server/cfg/users.cfg" },
		],
		consoleInput: false,
		dataMountPath: "/steamcmd/rust",
		description:
			"Your own Rust world with a custom seed, size and Oxide plugins.",
		docsUrl: "https://wiki.facepunch.com/rust/Creating-a-server",
		// Web RCON stays on: the image's own save-on-stop connects to it on
		// localhost. The identity is fixed, because it names the save folder.
		env: {
			RUST_APP_PORT: "28082",
			RUST_HEARTBEAT: "0",
			RUST_RCON_PORT: "28016",
			RUST_RCON_WEB: "1",
			RUST_SERVER_IDENTITY: "server",
			RUST_SERVER_PORT: "28015",
			RUST_SERVER_QUERYPORT: "28017",
			RUST_SERVER_STARTUP_ARGUMENTS:
				"-batchmode -load -nographics +server.secure 1",
			RUST_START_MODE: "0",
			RUST_UPDATE_CHECKING: "0",
		},
		family: "generic",
		fileOwner: "1000:1000",
		firstBootMinutes: 20,
		id: "rust",
		image:
			"didstopia/rust-server@sha256:c60a3ab044eb69019616951087834468aed478a11b449391376b23db05ddc38a",
		imageTag: "didstopia/rust-server:latest",
		installSizeGb: 12,
		joinHint:
			"In Rust, press F1 to open the console and type client.connect followed by the address.",
		minMemoryMb: 6144,
		name: "Rust",
		ports: [
			{ name: "game", port: 28_015, protocol: "udp", public: true },
			{ name: "query", port: 28_017, protocol: "udp", public: true },
			{ name: "rcon", port: 28_016, protocol: "tcp", public: false },
		],
		query: "a2s",
		queryPort: 28_017,
		quickCommands: [],
		recommendedPlan: "ember",
		shortName: "Rust",
		startedPattern: "Server startup complete",
		steamAppId: 252_490,
		stopCommand: "",
		stopTimeoutSeconds: 120,
		variables: [
			{
				default: "Alchemy Rust",
				key: "RUST_SERVER_NAME",
				label: "Server name",
				requiresRestart: true,
				role: "server-name",
				type: "string",
				userEditable: true,
			},
			{
				default: "An Alchemy server",
				description: "Shown on the connect screen.",
				key: "RUST_SERVER_DESCRIPTION",
				label: "Description",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description: "Link shown with the server. Empty for none.",
				// Passed even when empty: the image's own default is a link to
				// its Docker Hub page.
				forceEmpty: true,
				key: "RUST_SERVER_URL",
				label: "Website URL",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description: "Link to the header image shown in the server browser.",
				key: "RUST_SERVER_BANNER_URL",
				label: "Banner image URL",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "12345",
				description: "Seed of the generated map.",
				integer: true,
				key: "RUST_SERVER_SEED",
				label: "Map seed",
				min: 0,
				requiresRestart: true,
				type: "number",
				userEditable: true,
			},
			{
				default: "3500",
				description:
					"Map size from 1000 to 6000. A bigger map needs more memory and disk.",
				integer: true,
				key: "RUST_SERVER_WORLDSIZE",
				label: "World size",
				max: 6000,
				min: 1000,
				requiresRestart: true,
				type: "number",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Link to a custom map file. When set, the seed and the world size are ignored.",
				key: "RUST_SERVER_LEVELURL",
				label: "Custom map URL",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "50",
				integer: true,
				key: "RUST_SERVER_MAXPLAYERS",
				label: "Max players",
				min: 1,
				requiresRestart: true,
				role: "max-players",
				type: "number",
				userEditable: true,
			},
			{
				default: "300",
				description:
					"Seconds between automatic saves. A shorter time loses less when the server stops badly.",
				integer: true,
				key: "RUST_SERVER_SAVE_INTERVAL",
				label: "Save interval (seconds)",
				min: 1,
				requiresRestart: true,
				type: "number",
				userEditable: true,
			},
			{
				default: "",
				description:
					"The server also uses it to save the world when it stops, so it is never empty.",
				generate: "random32",
				key: "RUST_RCON_PASSWORD",
				label: "RCON password",
				// The image puts it into a ws:// URL path: no / ? or #.
				pattern: PLAIN_SECRET_PATTERN,
				patternMessage: PLAIN_SECRET_MESSAGE,
				requiresRestart: true,
				role: "rcon-password",
				type: "secret",
				userEditable: true,
			},
			{
				default: "false",
				description:
					"Installs the Oxide mod loader on start. Put plugins into oxide/plugins.",
				envValues: { false: "0", true: "1" },
				key: "RUST_OXIDE_ENABLED",
				label: "Oxide (uMod)",
				requiresRestart: true,
				type: "boolean",
				userEditable: true,
			},
		],
		wakeOnConnect: false,
	},
	satisfactory: {
		beta: true,
		configFiles: [
			{
				label: "Game.ini",
				path: "gamefiles/FactoryGame/Saved/Config/LinuxServer/Game.ini",
			},
			{
				label: "Engine.ini",
				path: "gamefiles/FactoryGame/Saved/Config/LinuxServer/Engine.ini",
			},
		],
		consoleInput: false,
		dataMountPath: "/config",
		description:
			"Build your factory together on a dedicated Satisfactory server that is always there.",
		docsUrl: "https://satisfactory.wiki.gg/wiki/Dedicated_servers",
		// VMOVERRIDE=true: the image otherwise exits on some virtual CPUs.
		env: {
			LOG: "false",
			PGID: "1000",
			PUID: "1000",
			SERVERGAMEPORT: "7777",
			SERVERMESSAGINGPORT: "8888",
			SKIPUPDATE: "false",
			VMOVERRIDE: "true",
		},
		// The image's init chowns /tmp/dumps under set -e and the container's
		// tmpfs /tmp hides it (exit on start), so the dumps live on the volume.
		extraMounts: [{ source: "logs/dumps", target: "/tmp/dumps" }],
		family: "generic",
		fileOwner: "1000:1000",
		firstBootMinutes: 10,
		id: "satisfactory",
		image:
			"wolveix/satisfactory-server@sha256:e33f39a824fa2093e1e2e27954be8df0f7276a816d93f5da8cdc1ddcd0d8e4d6",
		imageTag: "wolveix/satisfactory-server:latest",
		installSizeGb: 8,
		joinHint:
			"In Satisfactory, open Server Manager, choose Add Server and enter the address.",
		// The game asks for 8 GB. The 8 GB plan gives the game 7424 MB, so
		// the 16 GB plan is the smallest that fits.
		minMemoryMb: 8192,
		name: "Satisfactory",
		// All three are needed by players: game traffic, the HTTPS API the
		// client's Server Manager uses, and reliable messaging.
		ports: [
			{ name: "game", port: 7777, protocol: "udp", public: true },
			{ name: "api", port: 7777, protocol: "tcp", public: true },
			{ name: "messaging", port: 8888, protocol: "tcp", public: true },
		],
		query: "none",
		quickCommands: [],
		recommendedPlan: "blaze",
		shortName: "Satisfactory",
		startedPattern: String.raw`\(Engine Initialization\) Total time|Server API listening on`,
		steamAppId: 526_870,
		stopCommand: "",
		stopTimeoutSeconds: 120,
		variables: [
			{
				default: "Alchemy Satisfactory",
				description:
					"Used when the server is first claimed. After that, change it in the game's Server Manager.",
				key: "SERVERNAME",
				label: "Server name",
				requiresRestart: true,
				role: "server-name",
				type: "string",
				userEditable: true,
			},
			{
				default: "4",
				integer: true,
				key: "MAXPLAYERS",
				label: "Max players",
				min: 1,
				requiresRestart: true,
				role: "max-players",
				type: "number",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Claims the new server on its first start, so nobody else can. After that, change it in the game's Server Manager.",
				generate: "random32",
				key: "SERVERADMINPASSWORD",
				label: "Admin password",
				requiresRestart: true,
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Set when the server is first claimed. After that, change it in the game's Server Manager.",
				key: "SERVERPASSWORD",
				label: "Join password",
				requiresRestart: true,
				type: "secret",
				userEditable: true,
			},
			{
				default: "5",
				description: "How many rotating autosaves are kept.",
				integer: true,
				key: "AUTOSAVENUM",
				label: "Autosave slots",
				min: 1,
				requiresRestart: true,
				type: "number",
				userEditable: true,
			},
		],
		wakeOnConnect: false,
	},
	terraria: {
		beta: true,
		// The image rewrites its config from the startup variables on every
		// start, so there is no config file to edit.
		configFiles: [],
		consoleInput: true,
		dataMountPath: "/root/.local/share/Terraria/Worlds",
		description:
			"A vanilla Terraria world for you and your friends, saved between sessions.",
		docsUrl: "https://github.com/hexlo/terraria-server-docker",
		// priority=3 (normal): the image default asks for a higher process
		// priority. The ban list is kept on the data volume.
		env: {
			banlist: "/root/.local/share/Terraria/Worlds/banlist.txt",
			language: "en/US",
			port: "7777",
			priority: "3",
			upnp: "0",
			worldpath: "/root/.local/share/Terraria/Worlds",
		},
		family: "generic",
		fileOwner: "0:0",
		firstBootMinutes: 4,
		id: "terraria",
		image:
			"hexlo/terraria-server-docker@sha256:6680bad83f7907754bee36a7ed0c69f631a2121bec8b307cace8d3aec64caa29",
		imageTag: "hexlo/terraria-server-docker:latest",
		installSizeGb: 0.4,
		joinHint:
			"In Terraria, choose Multiplayer, then Join via IP, and enter the address and the port.",
		minMemoryMb: 1024,
		name: "Terraria",
		ports: [{ name: "game", port: 7777, protocol: "tcp", public: true }],
		query: "none",
		quickCommands: TERRARIA_QUICK_COMMANDS,
		recommendedPlan: "spark",
		shortName: "Terraria",
		startedPattern: "Server started",
		steamAppId: 105_600,
		// Saves the world, then exits. SIGTERM alone does not save.
		stopCommand: "exit",
		variables: [
			{
				default: "world1.wld",
				description:
					"World file to load. If it does not exist yet, a new world is created with the settings below and named after the file.",
				key: "world",
				label: "World file name",
				pattern: String.raw`^[A-Za-z0-9_-]+\.wld$`,
				patternMessage:
					"Use letters, digits, - and _ and end the name with .wld",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "medium",
				description: "Used only when a new world is created.",
				envValues: { large: "3", medium: "2", small: "1" },
				key: "autocreate",
				label: "World size",
				options: ["small", "medium", "large"],
				requiresRestart: true,
				type: "enum",
				userEditable: true,
			},
			{
				default: "classic",
				description: "Used only when a new world is created.",
				envValues: { classic: "0", expert: "1", journey: "3", master: "2" },
				key: "difficulty",
				label: "Difficulty",
				options: ["classic", "expert", "master", "journey"],
				requiresRestart: true,
				type: "enum",
				userEditable: true,
			},
			{
				default: "",
				description: "Used only when a new world is created.",
				key: "seed",
				label: "World seed",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "8",
				integer: true,
				key: "maxplayers",
				label: "Max players",
				max: 255,
				min: 1,
				requiresRestart: true,
				role: "max-players",
				type: "number",
				userEditable: true,
			},
			{
				default: "",
				description: "Players need it to join. Empty means anyone can join.",
				key: "password",
				label: "Join password",
				requiresRestart: true,
				type: "secret",
				userEditable: true,
			},
			{
				default: "Welcome!",
				description: "Shown to players when they join.",
				key: "motd",
				label: "Message of the day",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "true",
				description: "The server checks players for cheating.",
				envValues: { false: "0", true: "1" },
				key: "secure",
				label: "Cheat protection",
				requiresRestart: true,
				type: "boolean",
				userEditable: true,
			},
		],
		wakeOnConnect: false,
	},
	valheim: {
		beta: true,
		configFiles: [
			{ label: "Admins", path: "adminlist.txt" },
			{ label: "Banned players", path: "bannedlist.txt" },
			{ label: "Allowed players", path: "permittedlist.txt" },
		],
		consoleInput: false,
		dataMountPath: "/config",
		description:
			"A Viking world that waits for your group, with crossplay and BepInEx mods.",
		docsUrl: "https://github.com/community-valheim-tools/valheim-server-docker",
		// RESTART_CRON is empty on purpose: it turns the image's daily restart
		// off. The status and supervisor web pages stay off.
		env: {
			BACKUPS: "true",
			BACKUPS_MAX_COUNT: "5",
			PGID: "1000",
			PUID: "1000",
			RESTART_CRON: "",
			SERVER_PORT: "2456",
			STATUS_HTTP: "false",
			SUPERVISOR_HTTP: "false",
			TZ: "Etc/UTC",
			UPDATE_CRON: "*/15 * * * *",
			UPDATE_IF_IDLE: "true",
		},
		family: "generic",
		fileOwner: "1000:1000",
		firstBootMinutes: 5,
		id: "valheim",
		image:
			"ghcr.io/community-valheim-tools/valheim-server@sha256:f34d67ba8023e343b10ffda0144759a8c8d986f276510460315a01051bed8a6d",
		imageTag: "ghcr.io/community-valheim-tools/valheim-server:latest",
		installSizeGb: 1,
		joinHint:
			"In Valheim, choose Join Game, then Add Server, and enter the address and the server password.",
		minMemoryMb: 4096,
		name: "Valheim",
		ports: [
			{ name: "game", port: 2456, protocol: "udp", public: true },
			{ name: "query", port: 2457, protocol: "udp", public: true },
			{ name: "crossplay", port: 2458, protocol: "udp", public: true },
		],
		query: "a2s",
		queryPort: 2457,
		quickCommands: [],
		recommendedPlan: "ember",
		shortName: "Valheim",
		startedPattern: "Game server connected",
		steamAppId: 892_970,
		stopCommand: "",
		stopTimeoutSeconds: 120,
		variables: [
			{
				default: "Alchemy Valheim",
				key: "SERVER_NAME",
				label: "Server name",
				requiresRestart: true,
				role: "server-name",
				type: "string",
				userEditable: true,
			},
			{
				default: "Dedicated",
				description: "Name of the world save. Changing it starts a new world.",
				key: "WORLD_NAME",
				label: "World name",
				pattern: FILE_NAME_PATTERN,
				patternMessage: FILE_NAME_MESSAGE,
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Players need it to join. At least 5 characters, and it must not be part of the server name.",
				generate: "random32",
				key: "SERVER_PASS",
				label: "Server password",
				minLength: 5,
				requiresRestart: true,
				type: "secret",
				userEditable: true,
			},
			{
				default: "true",
				description:
					"Shows the server in the in-game server list. The player count that lets an empty server go to sleep needs this to be on.",
				key: "SERVER_PUBLIC",
				label: "List publicly",
				requiresRestart: true,
				type: "boolean",
				userEditable: true,
			},
			{
				default: "false",
				description:
					"Lets Xbox and Microsoft Store players join. Uses UDP port 2458.",
				key: "CROSSPLAY",
				label: "Crossplay",
				requiresRestart: true,
				type: "boolean",
				userEditable: true,
			},
			{
				default: "false",
				description:
					"Loads the BepInEx mod loader. Put plugins into bepinex/plugins.",
				key: "BEPINEX",
				label: "BepInEx mods",
				requiresRestart: true,
				type: "boolean",
				userEditable: true,
			},
			{
				default: "",
				description:
					"SteamID64 numbers of the admins, separated by spaces. When set, it replaces adminlist.txt.",
				key: "ADMINLIST_IDS",
				label: "Admin Steam IDs",
				pattern: "^[0-9]+( [0-9]+)*$",
				patternMessage: "Use SteamID64 numbers separated by single spaces",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
		],
		wakeOnConnect: false,
	},
};
