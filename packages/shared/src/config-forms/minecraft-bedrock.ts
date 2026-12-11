import { choiceField, numberField, textField, toggleField } from "./fields";
import type { ConfigFormSchema } from "./types";

/**
 * Minecraft Bedrock Dedicated Server `server.properties`.
 *
 * Keys, types, ranges and defaults: https://minecraft.wiki/w/Server.properties
 * (Bedrock Edition keys table, and the default file with its comments as
 * shipped with Bedrock Dedicated Server 1.26.66.1, read 2026-11-28). Where
 * the table and the shipped file disagree, the shipped file wins: key names
 * `content-log-console-output-enabled` and `content-log-level`, and the
 * compression threshold range 0 to 65535. The wiki page says the server must
 * be restarted for changes to take effect.
 *
 * `managedBy`: the itzg/minecraft-bedrock-server image sets the matching
 * property from SERVER_NAME, GAMEMODE, MAX_PLAYERS and LEVEL_NAME
 * (https://github.com/itzg/docker-minecraft-bedrock-server, which also says
 * not to set ports in server.properties). Alchemy always passes the first
 * three (`resolveGameEnv` in games-env.ts); the world is chosen on the Worlds tab.
 */

const NETWORK = { managedBy: { kind: "network" } } as const;

export const BEDROCK_SERVER_PROPERTIES: ConfigFormSchema = {
	dialect: "bedrock-properties",
	fields: [
		// Players
		textField(
			{
				default: "Dedicated Server",
				group: "Players",
				help: "Name shown to players. It can't contain a semicolon.",
				key: "server-name",
				label: "Server name",
			},
			{ managedBy: { kind: "variable", variable: "SERVER_NAME" } }
		),
		numberField(
			{
				default: "10",
				group: "Players",
				help: "How many people can be online at the same time.",
				key: "max-players",
				label: "Maximum players",
			},
			{ min: 1 },
			{ managedBy: { kind: "variable", variable: "MAX_PLAYERS" } }
		),
		toggleField({
			default: "true",
			group: "Players",
			help: "Only players listed in allowlist.json can join.",
			key: "allow-list",
			label: "Only allow listed players",
		}),
		toggleField({
			default: "true",
			group: "Players",
			help: "Players must be signed in to Xbox to join. Players joining over the internet always need it.",
			key: "online-mode",
			label: "Check Xbox accounts",
		}),
		numberField(
			{
				default: "30",
				group: "Players",
				help: "Minutes a player can do nothing before being kicked. 0 means never.",
				key: "player-idle-timeout",
				label: "Kick idle players after (minutes)",
			},
			{ min: 0 }
		),
		choiceField(
			{
				default: "member",
				group: "Players",
				help: "What new players may do the first time they join.",
				key: "default-player-permission-level",
				label: "New player permissions",
			},
			[
				{ label: "Visitor", value: "visitor" },
				{ label: "Member", value: "member" },
				{ label: "Operator", value: "operator" },
			]
		),
		choiceField(
			{
				default: "None",
				group: "Players",
				help: "Limits chat for players. Hidden chat still shows for operators.",
				key: "chat-restriction",
				label: "Chat",
			},
			[
				{ label: "Free chat", value: "None" },
				{ label: "Messages are dropped", value: "Dropped" },
				{ label: "Chat is hidden", value: "Disabled" },
			]
		),
		toggleField({
			default: "false",
			group: "Players",
			help: "Blocks skins made outside the Minecraft store and the game.",
			key: "disable-custom-skins",
			label: "Block custom skins",
		}),
		toggleField({
			default: "false",
			group: "Players",
			help: "Players must use the world's texture packs.",
			key: "texturepack-required",
			label: "Require texture packs",
		}),

		// World
		textField(
			{
				default: "Bedrock level",
				group: "World",
				help: "Name of the world and its folder.",
				key: "level-name",
				label: "World name",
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
		numberField(
			{
				default: "32",
				group: "World",
				help: "Farthest players can see, in chunks.",
				key: "view-distance",
				label: "View distance",
			},
			{ min: 5 }
		),
		numberField(
			{
				default: "4",
				group: "World",
				help: "How far from each player, in chunks, the world keeps moving.",
				key: "tick-distance",
				label: "Simulation distance",
			},
			{ max: 12, min: 4 }
		),
		toggleField({
			default: "true",
			group: "World",
			help: "Players' devices may build far away parts of the world themselves.",
			key: "client-side-chunk-generation-enabled",
			label: "Let devices build distant land",
		}),

		// Rules
		choiceField(
			{
				default: "survival",
				group: "Rules",
				help: "Game mode for new players.",
				key: "gamemode",
				label: "Game mode",
			},
			[
				{ aliases: ["0"], label: "Survival", value: "survival" },
				{ aliases: ["1"], label: "Creative", value: "creative" },
				{ aliases: ["2"], label: "Adventure", value: "adventure" },
			],
			{ managedBy: { kind: "variable", variable: "GAMEMODE" } }
		),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Use the game mode from this file even after the world was created with another one.",
			key: "force-gamemode",
			label: "Always use this game mode",
		}),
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
			]
		),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Players can use cheats such as commands.",
			key: "allow-cheats",
			label: "Allow cheats",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Players' devices ignore other players when they touch the world.",
			key: "disable-player-interaction",
			label: "Ignore other players",
		}),

		// Network
		numberField(
			{
				default: "19132",
				group: "Network",
				help: "Port players connect to.",
				key: "server-port",
				label: "Game port",
			},
			{ max: 65_535, min: 1 },
			NETWORK
		),
		numberField(
			{
				default: "19133",
				group: "Network",
				help: "Port players connect to over IPv6.",
				key: "server-portv6",
				label: "IPv6 port",
			},
			{ max: 65_535, min: 1 },
			NETWORK
		),
		choiceField(
			{
				default: "nethernet",
				group: "Network",
				help: "How players' devices talk to the server.",
				key: "transport",
				label: "Connection type",
			},
			[
				{ label: "RakNet", value: "raknet" },
				{ label: "NetherNet", value: "nethernet" },
			],
			NETWORK
		),
		textField(
			{
				default: "",
				group: "Network",
				help: "Ports used for player traffic.",
				key: "server-udp-ports",
				label: "Player traffic ports",
			},
			NETWORK
		),
		toggleField({
			default: "true",
			group: "Network",
			help: "Players on the same local network can find the server.",
			key: "enable-lan-visibility",
			label: "Show on local networks",
		}),
		numberField(
			{
				default: "1",
				group: "Network",
				help: "Messages smaller than this many bytes are not compressed.",
				key: "compression-threshold",
				label: "Compression threshold",
			},
			{ max: 65_535, min: 0 }
		),
		choiceField(
			{
				default: "zlib",
				group: "Network",
				help: "How network traffic is compressed.",
				key: "compression-algorithm",
				label: "Compression",
			},
			[
				{ label: "zlib", value: "zlib" },
				{ label: "Snappy", value: "snappy" },
			]
		),

		// Advanced
		numberField(
			{
				default: "8",
				group: "Advanced",
				help: "Most threads the server uses. 0 means as many as possible.",
				key: "max-threads",
				label: "Maximum threads",
			},
			{ min: 0 }
		),
		numberField(
			{
				default: "0.5",
				group: "Advanced",
				help: "How far a player's position may differ before the server corrects it. Above 1 makes cheating easier.",
				key: "player-position-acceptance-threshold",
				label: "Movement tolerance",
			},
			{ integer: false, min: 0 }
		),
		numberField(
			{
				default: "0.85",
				group: "Advanced",
				help: "How closely attacks must match where a player looks. 1 is exact, 0 allows up to 90 degrees.",
				key: "player-movement-action-direction-threshold",
				label: "Attack direction check",
			},
			{ integer: false, max: 1, min: 0 }
		),
		toggleField({
			default: "false",
			group: "Advanced",
			help: "Stricter checks when players get off mounts. Players with slow connections get more corrections.",
			key: "server-authoritative-dismount-strict",
			label: "Strict dismount checks",
		}),
		toggleField({
			default: "false",
			group: "Advanced",
			help: "Stricter checks when players touch mobs and each other. Players with slow connections notice it more.",
			key: "server-authoritative-entity-interactions-strict",
			label: "Strict interaction checks",
		}),
		toggleField({
			default: "true",
			group: "Advanced",
			help: "Sends block IDs that stay the same when other blocks change.",
			key: "block-network-ids-are-hashes",
			label: "Stable block IDs",
		}),
		toggleField({
			default: "false",
			group: "Advanced",
			help: "Writes add-on and content errors to a file.",
			key: "content-log-file-enabled",
			label: "Log content errors to a file",
		}),
		toggleField({
			default: "false",
			group: "Advanced",
			help: "Shows add-on and content errors in the console.",
			key: "content-log-console-output-enabled",
			label: "Show content errors in the console",
		}),
		choiceField(
			{
				default: "info",
				group: "Advanced",
				help: "Least serious content message that is logged.",
				key: "content-log-level",
				label: "Content log level",
			},
			[
				{ label: "Error", value: "error" },
				{ label: "Warning", value: "warning" },
				{ label: "Info", value: "info" },
				{ label: "Verbose", value: "verbose" },
			]
		),
		toggleField({
			default: "true",
			group: "Advanced",
			help: "When off, players can only join if a script lets them in.",
			key: "allow-player-joining",
			label: "Allow players to join",
		}),
	],
	id: "bedrock-server-properties",
	sources: [
		"https://minecraft.wiki/w/Server.properties",
		"https://github.com/itzg/docker-minecraft-bedrock-server",
	],
	title: "Bedrock server settings",
	toggleWords: { off: "false", on: "true" },
};
