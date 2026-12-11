import { choiceField, numberField, textField, toggleField } from "./fields";
import type { ConfigFormSchema } from "./types";

/**
 * Minecraft Java Edition `server.properties`.
 *
 * Keys, types, ranges and defaults: https://minecraft.wiki/w/Server.properties
 * (Java Edition keys table, Java 26.3, read 2026-11-28). The page says the
 * server must be restarted for changes to take effect.
 *
 * Legacy keys (`pvp`, `allow-nether`, `spawn-monsters`,
 * `enable-command-block`): https://minecraft.wiki/w/Server.properties?oldid=2994915
 * (May 2025). The current page's history says 25w35a replaced them with
 * game rules, so they show only when the file still has them.
 *
 * `managedBy`: the itzg/minecraft-server image sets a property from its
 * environment variable when the variable is set
 * (https://docker-minecraft-server.readthedocs.io/en/latest/configuration/server-properties/),
 * and Alchemy always passes MOTD, DIFFICULTY, MAX_PLAYERS, ONLINE_MODE and
 * ENABLE_RCON (`resolveGameEnv` in games-env.ts). The same page says the RCON
 * password is made at random on each start when RCON_PASSWORD is not set,
 * and that the ports must not be changed in the file.
 */

const NETWORK = { managedBy: { kind: "network" } } as const;

export const JAVA_SERVER_PROPERTIES: ConfigFormSchema = {
	dialect: "java-properties",
	fields: [
		// Players
		textField(
			{
				default: "A Minecraft Server",
				group: "Players",
				help: "Text shown under the server name in the server list.",
				key: "motd",
				label: "Server list message",
			},
			{ managedBy: { kind: "variable", variable: "MOTD" } }
		),
		numberField(
			{
				default: "20",
				group: "Players",
				help: "How many people can be online at the same time.",
				key: "max-players",
				label: "Maximum players",
			},
			{ max: 2_147_483_647, min: 0 },
			{ managedBy: { kind: "variable", variable: "MAX_PLAYERS" } }
		),
		toggleField({
			default: "true",
			group: "Players",
			help: "Only players on the whitelist can join. Operators can always join.",
			key: "white-list",
			label: "Only allow listed players",
		}),
		toggleField({
			default: "false",
			group: "Players",
			help: "When the whitelist is reloaded, players who are not on it are kicked.",
			key: "enforce-whitelist",
			label: "Kick players who are not listed",
		}),
		toggleField(
			{
				default: "true",
				group: "Players",
				help: "Players must sign in with a real Minecraft account to join.",
				key: "online-mode",
				label: "Check Minecraft accounts",
			},
			{ managedBy: { kind: "variable", variable: "ONLINE_MODE" } }
		),
		numberField({
			default: "0",
			group: "Players",
			help: "Minutes a player can do nothing before being kicked. 0 means never.",
			key: "player-idle-timeout",
			label: "Kick idle players after (minutes)",
		}),
		numberField(
			{
				default: "4",
				group: "Players",
				help: "How much operators may do, from 0 (least) to 4 (everything).",
				key: "op-permission-level",
				label: "Operator power level",
			},
			{ max: 4, min: 0 }
		),
		toggleField({
			default: "false",
			group: "Players",
			help: "The server list shows how many people are online, but not their names.",
			key: "hide-online-players",
			label: "Hide who is online",
		}),
		toggleField({
			default: "true",
			group: "Players",
			help: "Only lets in players whose account has a key signed by Mojang.",
			key: "enforce-secure-profile",
			label: "Require signed accounts",
		}),
		toggleField({
			default: "false",
			group: "Players",
			help: "Shows players the rules saved in the codeofconduct folder.",
			key: "enable-code-of-conduct",
			label: "Show a code of conduct",
		}),
		textField({
			default: "",
			group: "Players",
			help: "Web address of a resource pack players download when they join.",
			key: "resource-pack",
			label: "Resource pack link",
		}),
		toggleField({
			default: "false",
			group: "Players",
			help: "Players who say no to the resource pack are disconnected.",
			key: "require-resource-pack",
			label: "Require the resource pack",
		}),
		textField({
			default: "",
			group: "Players",
			help: "Your own text on the resource pack question.",
			key: "resource-pack-prompt",
			label: "Resource pack message",
		}),

		// World
		textField(
			{
				default: "world",
				group: "World",
				help: "Name of the folder that holds the world.",
				key: "level-name",
				label: "World folder",
			},
			{ managedBy: { kind: "worlds" } }
		),
		textField({
			default: "",
			group: "World",
			help: "Leave empty for a random seed. Used when a new world is created.",
			key: "level-seed",
			label: "World seed",
		}),
		choiceField(
			{
				default: "minecraft:normal",
				group: "World",
				help: "Shape of the land. Used when a new world is created.",
				key: "level-type",
				label: "World type",
			},
			[
				{ aliases: ["normal"], label: "Normal", value: "minecraft:normal" },
				{ aliases: ["flat"], label: "Flat", value: "minecraft:flat" },
				{
					aliases: ["large_biomes"],
					label: "Large biomes",
					value: "minecraft:large_biomes",
				},
				{
					aliases: ["amplified"],
					label: "Amplified",
					value: "minecraft:amplified",
				},
				{
					aliases: ["single_biome_surface"],
					label: "Single biome",
					value: "minecraft:single_biome_surface",
				},
			]
		),
		toggleField({
			default: "true",
			group: "World",
			help: "Villages and other structures appear. Dungeons appear either way.",
			key: "generate-structures",
			label: "Generate structures",
		}),
		toggleField(
			{
				default: "true",
				group: "World",
				help: "Players can travel to the Nether. Older Minecraft versions only.",
				key: "allow-nether",
				label: "Allow the Nether",
			},
			{ legacy: true }
		),
		numberField(
			{
				default: "29999984",
				group: "World",
				help: "How far the world reaches from the center, in blocks.",
				key: "max-world-size",
				label: "World border radius",
			},
			{ max: 29_999_984, min: 1 }
		),
		numberField(
			{
				default: "10",
				group: "World",
				help: "How far players can see, in chunks.",
				key: "view-distance",
				label: "View distance",
			},
			{ max: 32, min: 3 }
		),
		numberField(
			{
				default: "10",
				group: "World",
				help: "How far from each player, in chunks, mobs and crops keep moving.",
				key: "simulation-distance",
				label: "Simulation distance",
			},
			{ max: 32, min: 3 }
		),

		// Rules
		choiceField(
			{
				default: "easy",
				group: "Rules",
				help: "How hard the game is.",
				key: "difficulty",
				label: "Difficulty",
			},
			[
				{ aliases: ["0"], label: "Peaceful", value: "peaceful" },
				{ aliases: ["1"], label: "Easy", value: "easy" },
				{ aliases: ["2"], label: "Normal", value: "normal" },
				{ aliases: ["3"], label: "Hard", value: "hard" },
			],
			{ managedBy: { kind: "variable", variable: "DIFFICULTY" } }
		),
		choiceField(
			{
				default: "survival",
				group: "Rules",
				help: "Game mode for players who join.",
				key: "gamemode",
				label: "Game mode",
			},
			[
				{ aliases: ["0"], label: "Survival", value: "survival" },
				{ aliases: ["1"], label: "Creative", value: "creative" },
				{ aliases: ["2"], label: "Adventure", value: "adventure" },
				{ aliases: ["3"], label: "Spectator", value: "spectator" },
			]
		),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Players are put back in the default game mode each time they join.",
			key: "force-gamemode",
			label: "Always use the default game mode",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "New worlds are created in hardcore mode, where dying ends the game for that player.",
			key: "hardcore",
			label: "Hardcore",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Lets players fly in Survival when a mod or plugin gives them flight.",
			key: "allow-flight",
			label: "Allow flying",
		}),
		numberField(
			{
				default: "16",
				group: "Rules",
				help: "Blocks around the spawn point that only operators can change. 0 turns it off.",
				key: "spawn-protection",
				label: "Spawn protection radius",
			},
			{ min: 0 }
		),
		toggleField(
			{
				default: "true",
				group: "Rules",
				help: "Players can hurt each other. Older Minecraft versions only.",
				key: "pvp",
				label: "Player versus player",
			},
			{ legacy: true }
		),
		toggleField(
			{
				default: "true",
				group: "Rules",
				help: "Monsters can spawn. Older Minecraft versions only.",
				key: "spawn-monsters",
				label: "Spawn monsters",
			},
			{ legacy: true }
		),
		toggleField(
			{
				default: "false",
				group: "Rules",
				help: "Command blocks work. Older Minecraft versions only.",
				key: "enable-command-block",
				label: "Allow command blocks",
			},
			{ legacy: true }
		),

		// Network
		numberField(
			{
				default: "25565",
				group: "Network",
				help: "Port players connect to.",
				key: "server-port",
				label: "Game port",
			},
			{ max: 65_534, min: 1 },
			NETWORK
		),
		textField(
			{
				default: "",
				group: "Network",
				help: "Address the server listens on. Empty means all.",
				key: "server-ip",
				label: "Listen address",
			},
			NETWORK
		),
		toggleField({
			default: "true",
			group: "Network",
			help: "When off, the server shows as offline in the server list.",
			key: "enable-status",
			label: "Show in the server list",
		}),
		toggleField({
			default: "false",
			group: "Network",
			help: "Lets tools ask the server for details such as who is online.",
			key: "enable-query",
			label: "Answer server queries",
		}),
		numberField(
			{
				default: "25565",
				group: "Network",
				help: "Port used for server queries.",
				key: "query.port",
				label: "Query port",
			},
			{ max: 65_534, min: 1 },
			NETWORK
		),
		toggleField({
			default: "false",
			group: "Network",
			help: "Lets other servers send players here with the transfer command.",
			key: "accepts-transfers",
			label: "Accept transfers from other servers",
		}),
		numberField(
			{
				default: "256",
				group: "Network",
				help: "Messages bigger than this many bytes are compressed. -1 turns compression off.",
				key: "network-compression-threshold",
				label: "Compression threshold",
			},
			{ min: -1 }
		),
		numberField({
			default: "0",
			group: "Network",
			help: "How many packets a player may send before being kicked. 0 turns this off.",
			key: "rate-limit",
			label: "Packet limit",
		}),

		// Advanced
		toggleField(
			{
				default: "false",
				group: "Advanced",
				help: "Lets tools send console commands over the network.",
				key: "enable-rcon",
				label: "Remote console",
			},
			{ managedBy: { kind: "variable", variable: "ENABLE_RCON" } }
		),
		textField(
			{
				default: "",
				group: "Advanced",
				help: "Password for the remote console.",
				key: "rcon.password",
				label: "Remote console password",
			},
			{ managedBy: { kind: "variable" }, secret: true }
		),
		numberField(
			{
				default: "25575",
				group: "Advanced",
				help: "Port used by the remote console.",
				key: "rcon.port",
				label: "Remote console port",
			},
			{ max: 65_534, min: 1 },
			NETWORK
		),
		toggleField({
			default: "true",
			group: "Advanced",
			help: "Operators see the output of console commands in chat.",
			key: "broadcast-console-to-ops",
			label: "Show console output to operators",
		}),
		toggleField({
			default: "true",
			group: "Advanced",
			help: "Operators see the output of remote console commands in chat.",
			key: "broadcast-rcon-to-ops",
			label: "Show remote console output to operators",
		}),
		numberField(
			{
				default: "2",
				group: "Advanced",
				help: "Power level that data pack functions run with, from 1 to 4.",
				key: "function-permission-level",
				label: "Function power level",
			},
			{ max: 4, min: 1 }
		),
		toggleField({
			default: "true",
			group: "Advanced",
			help: "Player IP addresses appear in the log and console.",
			key: "log-ips",
			label: "Log player IP addresses",
		}),
		toggleField({
			default: "false",
			group: "Advanced",
			help: "Kicks players whose internet provider is not the one Mojang saw when they signed in.",
			key: "prevent-proxy-connections",
			label: "Block mismatched connections",
		}),
		numberField(
			{
				default: "100",
				group: "Advanced",
				help: "How far away players see mobs and items, as a percentage of normal.",
				key: "entity-broadcast-range-percentage",
				label: "Mob visibility range (%)",
			},
			{ max: 1000, min: 10 }
		),
		numberField({
			default: "60",
			group: "Advanced",
			help: "Seconds with nobody online before the server pauses. A negative number means never.",
			key: "pause-when-empty-seconds",
			label: "Pause when empty after (seconds)",
		}),
		numberField(
			{
				default: "60000",
				group: "Advanced",
				help: "Milliseconds one tick may take before the server stops itself. -1 turns this off.",
				key: "max-tick-time",
				label: "Frozen server timeout",
			},
			{ min: -1 }
		),
		numberField({
			default: "1000000",
			group: "Advanced",
			help: "Limit on block updates in a row before the rest are skipped. A negative number removes the limit.",
			key: "max-chained-neighbor-updates",
			label: "Chained block update limit",
		}),
		toggleField({
			default: "true",
			group: "Advanced",
			help: "Saves world data straight away so a crash does less damage. Can slow saving.",
			key: "sync-chunk-writes",
			label: "Safe world saving",
		}),
		choiceField(
			{
				default: "deflate",
				group: "Advanced",
				help: "How world files are packed. Chunks already saved are not changed.",
				key: "region-file-compression",
				label: "World file compression",
			},
			[
				{ label: "Deflate", value: "deflate" },
				{ label: "LZ4", value: "lz4" },
				{ label: "None", value: "none" },
			]
		),
		textField({
			default: "vanilla",
			group: "Advanced",
			help: "Data packs turned on when a new world is created, separated by commas.",
			key: "initial-enabled-packs",
			label: "Data packs turned on",
		}),
		textField({
			default: "",
			group: "Advanced",
			help: "Data packs left off when a new world is created, separated by commas.",
			key: "initial-disabled-packs",
			label: "Data packs left off",
		}),
		textField({
			default: "{}",
			group: "Advanced",
			help: "Custom settings for the world generator, used with some world types.",
			key: "generator-settings",
			label: "World generator settings",
		}),
		textField({
			default: "",
			group: "Advanced",
			help: "Resource pack ID, written as a UUID.",
			key: "resource-pack-id",
			label: "Resource pack ID",
		}),
		textField({
			default: "",
			group: "Advanced",
			help: "SHA-1 checksum of the resource pack in lowercase, so players can check the download.",
			key: "resource-pack-sha1",
			label: "Resource pack checksum",
		}),
		textField({
			default: "",
			group: "Advanced",
			help: "Web address players get from the report a bug option. Empty means none.",
			key: "bug-report-link",
			label: "Bug report link",
		}),
		toggleField({
			default: "true",
			group: "Advanced",
			help: "Uses faster networking on Linux.",
			key: "use-native-transport",
			label: "Fast networking",
		}),
		toggleField({
			default: "false",
			group: "Advanced",
			help: "Shares tick timing with Java monitoring tools.",
			key: "enable-jmx-monitoring",
			label: "Java monitoring",
		}),
	],
	id: "java-server-properties",
	sources: [
		"https://minecraft.wiki/w/Server.properties",
		"https://minecraft.wiki/w/Server.properties?oldid=2994915",
		"https://docker-minecraft-server.readthedocs.io/en/latest/configuration/server-properties/",
	],
	title: "Minecraft server settings",
	toggleWords: { off: "false", on: "true" },
};
