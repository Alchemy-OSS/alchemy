import {
	MINECRAFT_BEDROCK_QUICK_COMMANDS,
	MINECRAFT_JAVA_QUICK_COMMANDS,
} from "./game-quick-commands";
import type { CoreGameId, GameDefinition, GameEula } from "./games";

/**
 * The two Minecraft editions, among the four games Alchemy started with.
 *
 * This file imports only types from `./games` (which spreads
 * {@link MINECRAFT_GAMES} into `GAMES`), so there is no import cycle at run
 * time.
 */

/** The Minecraft EULA (both editions). */
export const MINECRAFT_EULA: GameEula = {
	envKey: "EULA",
	envValue: "TRUE",
	name: "Minecraft End User License Agreement",
	url: "https://aka.ms/MinecraftEULA",
};

/** Mojang's required disclaimer for Minecraft-related services (B7). */
export const MINECRAFT_DISCLAIMER =
	"NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.";

export const MINECRAFT_GAMES: Record<
	Extract<CoreGameId, "minecraft-bedrock" | "minecraft-java">,
	GameDefinition
> = {
	"minecraft-bedrock": {
		configFiles: [
			{ label: "server.properties", path: "server.properties" },
			{ label: "Allowlist", path: "allowlist.json" },
			{ label: "Permissions", path: "permissions.json" },
		],
		consoleInput: true,
		dataMountPath: "/data",
		description: "Cross-play for console, mobile and Windows players.",
		docsUrl: "https://github.com/itzg/docker-minecraft-bedrock-server",
		env: { TZ: "UTC" },
		eula: MINECRAFT_EULA,
		family: "minecraft-bedrock",
		fileOwner: "1000:1000",
		firstBootMinutes: 5,
		id: "minecraft-bedrock",
		image:
			"itzg/minecraft-bedrock-server@sha256:b6c5dc8c6decfb1e545e95f25da6c442000c1a9c5b46c102a82ea44b25573af0",
		imageTag: "itzg/minecraft-bedrock-server:latest",
		installSizeGb: 0.2,
		minMemoryMb: 1024,
		name: "Minecraft: Bedrock Edition",
		ports: [{ name: "game", port: 19_132, protocol: "udp", public: true }],
		query: "none",
		quickCommands: MINECRAFT_BEDROCK_QUICK_COMMANDS,
		recommendedPlan: "spark",
		shortName: "Bedrock",
		startedPattern: "Server started\\.",
		stopCommand: "stop",
		variables: [
			{
				default: "LATEST",
				key: "VERSION",
				label: "Bedrock version",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "Alchemy Bedrock",
				key: "SERVER_NAME",
				label: "Server name",
				requiresRestart: true,
				role: "server-name",
				type: "string",
				userEditable: true,
			},
			{
				default: "survival",
				key: "GAMEMODE",
				label: "Game mode",
				options: ["survival", "creative", "adventure"],
				requiresRestart: true,
				type: "enum",
				userEditable: true,
			},
			{
				default: "10",
				key: "MAX_PLAYERS",
				label: "Max players",
				requiresRestart: true,
				role: "max-players",
				type: "number",
				userEditable: true,
			},
			{
				default: "",
				description:
					'Active world in worlds/ (itzg LEVEL_NAME); empty = "Bedrock level". Managed from the Worlds tab.',
				key: "LEVEL_NAME",
				label: "World",
				requiresRestart: true,
				type: "string",
				userEditable: false,
			},
		],
		wakeOnConnect: true,
	},
	"minecraft-java": {
		configFiles: [
			{ label: "server.properties", path: "server.properties" },
			{ label: "Operators", path: "ops.json" },
			{ label: "Whitelist", path: "whitelist.json" },
		],
		consoleInput: true,
		dataMountPath: "/data",
		description:
			"Vanilla, Paper, Fabric, Forge or modpacks. Any version, one click.",
		docsUrl: "https://docker-minecraft-server.readthedocs.io",
		env: {
			CREATE_CONSOLE_IN_PIPE: "true",
			ENABLE_RCON: "true",
			MEMORY: "{{MEMORY_MB}}M",
			TZ: "UTC",
		},
		eula: MINECRAFT_EULA,
		family: "minecraft-java",
		fileOwner: "1000:1000",
		firstBootMinutes: 6,
		id: "minecraft-java",
		image:
			"itzg/minecraft-server@sha256:e528e38848e1456d683a60c624ce2b1a5ae15d1b221d368108fa05853388285a",
		imageTag: "itzg/minecraft-server:latest",
		installSizeGb: 1,
		minMemoryMb: 2048,
		name: "Minecraft: Java Edition",
		ports: [
			{ name: "game", port: 25_565, protocol: "tcp", public: true },
			{ name: "rcon", port: 25_575, protocol: "tcp", public: false },
		],
		query: "minecraft",
		quickCommands: MINECRAFT_JAVA_QUICK_COMMANDS,
		recommendedPlan: "ember",
		shortName: "Minecraft",
		startedPattern: String.raw`Done \([\d.]+s\)! For help, type "help"`,
		stopCommand: "stop",
		variables: [
			{
				default: "PAPER",
				key: "TYPE",
				label: "Server type",
				options: [
					"VANILLA",
					"PAPER",
					"PURPUR",
					"FABRIC",
					"FORGE",
					"NEOFORGE",
					"QUILT",
					"MODRINTH",
					"AUTO_CURSEFORGE",
					"FTBA",
				],
				requiresRestart: true,
				type: "enum",
				userEditable: true,
			},
			{
				default: "LATEST",
				description: "LATEST, SNAPSHOT or an exact version like 1.21.4",
				key: "VERSION",
				label: "Minecraft version",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "An Alchemy server",
				key: "MOTD",
				label: "Message of the day",
				requiresRestart: true,
				role: "server-name",
				type: "string",
				userEditable: true,
			},
			{
				default: "normal",
				key: "DIFFICULTY",
				label: "Difficulty",
				options: ["peaceful", "easy", "normal", "hard"],
				requiresRestart: true,
				type: "enum",
				userEditable: true,
			},
			{
				default: "20",
				key: "MAX_PLAYERS",
				label: "Max players",
				requiresRestart: true,
				role: "max-players",
				type: "number",
				userEditable: true,
			},
			{
				default: "true",
				key: "ONLINE_MODE",
				label: "Online mode",
				requiresRestart: true,
				type: "boolean",
				userEditable: true,
			},
			{
				default: "",
				description:
					'Modrinth modpack slug, project id or page URL (used when Server type is MODRINTH), e.g. "cobblemon-fabric".',
				group: "modpack",
				key: "MODRINTH_MODPACK",
				label: "Modrinth modpack",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Optional modpack version id or number; empty = newest for the Minecraft version.",
				group: "modpack",
				key: "MODRINTH_VERSION",
				label: "Modpack version",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description:
					'CurseForge modpack slug (used when Server type is AUTO_CURSEFORGE), e.g. "all-the-mods-10".',
				group: "modpack",
				key: "CF_SLUG",
				label: "CurseForge modpack",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description: "Optional CurseForge file id; empty = newest.",
				group: "modpack",
				key: "CF_FILE_ID",
				label: "CurseForge file id",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Feed The Beast modpack id (used when Server type is FTBA), e.g. 126.",
				group: "modpack",
				key: "FTB_MODPACK_ID",
				label: "FTB modpack id",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description: "Optional FTB version id; empty = newest.",
				group: "modpack",
				key: "FTB_MODPACK_VERSION_ID",
				label: "FTB version id",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description:
					'Active world directory (itzg LEVEL); empty = "world". Managed from the Worlds tab.',
				key: "LEVEL",
				label: "World",
				requiresRestart: true,
				type: "string",
				userEditable: false,
			},
			{
				default: "auto",
				description:
					"Java version the server runs on. auto picks the Java this Minecraft version needs. Applies on the next start.",
				group: "runtime",
				key: "JAVA_RUNTIME",
				label: "Java",
				options: ["auto", "java8", "java16", "java17", "java21", "java25"],
				requiresRestart: true,
				type: "enum",
				userEditable: true,
			},
		],
		wakeOnConnect: true,
	},
};
