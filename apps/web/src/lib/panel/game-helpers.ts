import type { GameServerDto } from "@alchemy/shared/api";
import {
	GAMES,
	type GameDefinition,
	type GameId,
	type QuickCommand,
} from "@alchemy/shared/games";

export type { QuickCommand } from "@alchemy/shared/games";

/**
 * Quick commands under the console input, from the game definition
 * (`@alchemy/shared/game-quick-commands`). The broadcast and save commands
 * of the first four games match `@alchemy/shared/schedule-templates`, so
 * the chips and the schedule templates send the same text (v7 P2). Empty
 * when the game reads no console input: the panel then hides the row.
 */
export function quickCommands(gameId: GameId): QuickCommand[] {
	const game = GAMES[gameId];
	return game.consoleInput ? game.quickCommands : [];
}

/** Whether the game's console reads commands (false: no input, no chips). */
export function hasConsoleInput(gameId: GameId): boolean {
	return GAMES[gameId].consoleInput;
}

/** Source engine servers (TF2, CS2, Garry's Mod, Left 4 Dead 2). */
export function isSourceGame(gameId: GameId): boolean {
	return GAMES[gameId].family === "source";
}

export interface ConnectInstructions {
	/** Address (host:port) to show and copy, or null when not known yet. */
	address: string | null;
	/** What to copy for one-click joining (e.g. the full `connect` command). */
	copyValue: string | null;
	/** steam:// URL for Source games. */
	joinUrl: string | null;
	steps: string[];
}

export function connectInstructions(
	server: GameServerDto
): ConnectInstructions {
	const address = server.connectAddress;
	if (!address) {
		return {
			address: null,
			copyValue: null,
			joinUrl: null,
			steps: [
				"Your connect address appears here as soon as the server has a public IP.",
			],
		};
	}
	const game = GAMES[server.gameId];
	switch (game.family) {
		case "minecraft-java":
			return {
				address,
				copyValue: address,
				joinUrl: null,
				steps: [
					"Open Minecraft: Java Edition and click Multiplayer.",
					"Choose Add Server (or Direct Connection).",
					`Paste ${address} as the server address and join.`,
				],
			};
		case "minecraft-bedrock": {
			const [host, port = "19132"] = splitHostPort(address);
			return {
				address,
				copyValue: address,
				joinUrl: null,
				steps: [
					"Open Minecraft (Bedrock) and go to Play → Servers.",
					"Scroll down and tap Add Server.",
					`Server address: ${host} · Port: ${port}.`,
				],
			};
		}
		case "source": {
			const command = `connect ${address}`;
			return {
				address,
				copyValue: command,
				joinUrl: `steam://connect/${address}`,
				steps: [
					"Enable the developer console in the game's settings.",
					"Open the console with the ~ key.",
					`Run: ${command}`,
				],
			};
		}
		default:
			return {
				address,
				copyValue: address,
				joinUrl: null,
				steps: [
					...(game.joinHint ? [game.joinHint] : []),
					`Server address: ${address}`,
				],
			};
	}
}

/** Split "host:port" (also handles "[ipv6]:port"). */
export function splitHostPort(address: string): [string, string | undefined] {
	if (address.startsWith("[")) {
		const end = address.indexOf("]");
		const host = address.slice(1, end);
		const rest = address.slice(end + 1);
		return [host, rest.startsWith(":") ? rest.slice(1) : undefined];
	}
	const index = address.lastIndexOf(":");
	if (index === -1 || address.indexOf(":") !== index) {
		return [address, undefined];
	}
	return [address.slice(0, index), address.slice(index + 1)];
}

const COMMON_PROMPTS = [
	"Why did my server crash? Check the console.",
	"How are CPU and memory doing right now?",
];

/** Neutral prompts: the common two, plus the game's first config file. */
function neutralPrompts(game: GameDefinition): string[] {
	const [config] = game.configFiles;
	return config
		? [...COMMON_PROMPTS, `Explain the settings in ${config.label}.`]
		: [...COMMON_PROMPTS];
}

export function suggestedPrompts(gameId: GameId): string[] {
	switch (gameId) {
		case "minecraft-java":
			return [
				...COMMON_PROMPTS,
				"Set the difficulty to hard and enable PvP in server.properties.",
				"Who is online right now?",
				"Add Notch to the whitelist and turn the whitelist on.",
			];
		case "minecraft-bedrock":
			return [
				...COMMON_PROMPTS,
				"Change the gamemode to creative in server.properties.",
				"Add a player to the allowlist.",
			];
		case "cs2":
			return [
				...COMMON_PROMPTS,
				"Set up a 5v5 competitive config with overtime enabled in server.cfg.",
				"Change the map to de_mirage.",
			];
		case "tf2":
			return [
				...COMMON_PROMPTS,
				"Write a server.cfg for a casual 24-player 2fort server.",
				"Add pl_upward and koth_harvest_final to the map cycle.",
			];
		default:
			return neutralPrompts(GAMES[gameId]);
	}
}

/** v7 P5: console filter (over a stripped-ANSI copy of the buffered lines). */
export const CONSOLE_FILTERS = ["all", "problems", "chat", "commands"] as const;
export type ConsoleFilter = (typeof CONSOLE_FILTERS)[number];

export const CONSOLE_FILTER_LABELS: Record<ConsoleFilter, string> = {
	all: "All",
	chat: "Chat",
	commands: "Commands",
	problems: "Warnings & errors",
};

/** `> cmd` local echo of a command sent from this browser (ANSI stripped). */
const LOCAL_ECHO_LINE = /^> \S/;

/** `[12:00:00] [Server thread/WARN]:`, `[12:00:00 ERROR]:`, stack traces. */
const MINECRAFT_JAVA_PROBLEMS =
	/\[[^\]]*[/ ](?:WARN|ERROR|FATAL)\]|Exception\b|^\s*at [\w$.]+\(|^Caused by: /;
/** `<Steve> hi`, `[Not Secure] <Steve> hi`, `[Server] hi`, `* Steve waves`. */
const MINECRAFT_JAVA_CHAT =
	/\]:\s+(?:\[Not Secure\]\s+)?(?:<[^>]+>\s|\[Server\]\s|\* \S+ )/;
const MINECRAFT_JAVA_COMMANDS = / issued server command: |\[Rcon(?:: |\])/;

/** `[2026-01-01 12:00:00:000 ERROR] …`. */
const MINECRAFT_BEDROCK_PROBLEMS = /\b(?:WARN|ERROR)\]|\bERROR\b/;
const MINECRAFT_BEDROCK_CHAT = /\]\s+(?:<[^>]+>|\[Server\])\s/;
const MINECRAFT_BEDROCK_COMMANDS = /\bcommand\b.*\b(?:executed|issued)\b/i;

const SOURCE_PROBLEMS = /\b(?:warning|error|failed|fatal)\b/i;
/** `"Name<2><[U:1:123]><Red>" say "hi"` and `Console: hi`. */
const SOURCE_CHAT = /"[^"]*<\d+><[^>]*><[^>]*>" say(?:_team)? "|^Console: /;
const SOURCE_COMMANDS = /\brcon from "[^"]*": command "|^\] \S/;

/** Any game: `error`, `exception`, `fatal`, `warn` / `warning` in any case. */
const NEUTRAL_PROBLEMS = /\b(?:error|exception|fatal|warn(?:ing)?)\b/i;

interface ConsolePatterns {
	/** Null when the game's chat lines cannot be told apart. */
	chat: RegExp | null;
	/** Null when only this browser's own `> cmd` echo counts as a command. */
	commands: RegExp | null;
	problems: RegExp;
}

/** Per-game console filter patterns, by the game's family. */
export function consolePatterns(gameId: GameId): ConsolePatterns {
	switch (GAMES[gameId].family) {
		case "minecraft-java":
			return {
				chat: MINECRAFT_JAVA_CHAT,
				commands: MINECRAFT_JAVA_COMMANDS,
				problems: MINECRAFT_JAVA_PROBLEMS,
			};
		case "minecraft-bedrock":
			return {
				chat: MINECRAFT_BEDROCK_CHAT,
				commands: MINECRAFT_BEDROCK_COMMANDS,
				problems: MINECRAFT_BEDROCK_PROBLEMS,
			};
		case "source":
			return {
				chat: SOURCE_CHAT,
				commands: SOURCE_COMMANDS,
				problems: SOURCE_PROBLEMS,
			};
		default:
			return { chat: null, commands: null, problems: NEUTRAL_PROBLEMS };
	}
}

/**
 * Filters the console offers for a game: no "Chat" when chat lines cannot
 * be recognised, and no "Commands" when the game has neither a command
 * pattern nor console input (so there is no local echo either).
 */
export function consoleFilters(gameId: GameId): ConsoleFilter[] {
	const patterns = consolePatterns(gameId);
	return CONSOLE_FILTERS.filter((filter) => {
		if (filter === "chat") {
			return patterns.chat !== null;
		}
		if (filter === "commands") {
			return patterns.commands !== null || hasConsoleInput(gameId);
		}
		return true;
	});
}

/** Whether a stripped console line belongs to `filter` for `gameId`. */
export function consoleLineMatches(
	gameId: GameId,
	filter: ConsoleFilter,
	line: string
): boolean {
	if (filter === "all") {
		return true;
	}
	if (filter === "commands" && LOCAL_ECHO_LINE.test(line)) {
		return true;
	}
	return consolePatterns(gameId)[filter]?.test(line) ?? false;
}
