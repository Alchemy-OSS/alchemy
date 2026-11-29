import type { GameId } from "@alchemy/shared/games";

/**
 * Console autocomplete: the commands each game understands, with a one-line
 * hint, and the engine that turns what is typed into suggestions.
 *
 * A game adds its commands by returning a list from {@link consoleCommands}.
 * A command is a small tree: `subs` are fixed words that follow it
 * ("whitelist add"), `args` are values ("<player>", "<mode>").
 */

export type ConsoleArgKind = "choice" | "player" | "text";

export interface ConsoleArg {
	/** Values offered for a "choice" argument. */
	choices?: readonly string[];
	kind: ConsoleArgKind;
	/** Shown in the usage line, e.g. "player" gives "<player>". */
	name: string;
	optional?: boolean;
}

export interface ConsoleCommandSpec {
	args?: readonly ConsoleArg[];
	/** One line, plain words. */
	hint: string;
	name: string;
	/** Fixed words that may follow, each with its own arguments. */
	subs?: readonly ConsoleCommandSpec[];
}

const player = (name = "player", optional = false): ConsoleArg => ({
	kind: "player",
	name,
	optional,
});
const text = (name: string, optional = false): ConsoleArg => ({
	kind: "text",
	name,
	optional,
});
const choice = (
	name: string,
	choices: readonly string[],
	optional = false
): ConsoleArg => ({ choices, kind: "choice", name, optional });

const cmd = (
	name: string,
	hint: string,
	args?: readonly ConsoleArg[],
	subs?: readonly ConsoleCommandSpec[]
): ConsoleCommandSpec => ({ args, hint, name, subs });

const GAME_MODES = ["survival", "creative", "adventure", "spectator"];
const DIFFICULTIES = ["peaceful", "easy", "normal", "hard"];
const TIMES = ["day", "noon", "night", "midnight"];
const ON_OFF = ["true", "false"];
const ZERO_ONE = ["0", "1"];

const JAVA_GAME_RULES = [
	"keepInventory",
	"doDaylightCycle",
	"doWeatherCycle",
	"doMobSpawning",
	"mobGriefing",
	"doFireTick",
	"doImmediateRespawn",
	"playersSleepingPercentage",
	"randomTickSpeed",
	"showDeathMessages",
	"announceAdvancements",
	"naturalRegeneration",
	"pvp",
	"spawnRadius",
	"commandBlockOutput",
	"sendCommandFeedback",
];

const TIME_SUBS: readonly ConsoleCommandSpec[] = [
	cmd("set", "Set the time of day", [choice("time", TIMES)]),
	cmd("add", "Move the time forward", [text("ticks")]),
	cmd("query", "Show the time", [
		choice("clock", ["daytime", "gametime", "day"]),
	]),
];

const MINECRAFT_JAVA: readonly ConsoleCommandSpec[] = [
	cmd("advancement", "Give or take advancements", undefined, [
		cmd("grant", "Give advancements to a player", [
			player(),
			choice("which", ["everything", "only", "from", "through", "until"]),
		]),
		cmd("revoke", "Take advancements from a player", [
			player(),
			choice("which", ["everything", "only", "from", "through", "until"]),
		]),
	]),
	cmd("ban", "Ban a player", [player(), text("reason", true)]),
	cmd("ban-ip", "Ban an IP address", [text("address"), text("reason", true)]),
	cmd("banlist", "Show who is banned", [
		choice("list", ["players", "ips"], true),
	]),
	cmd("clear", "Empty a player's inventory", [player(), text("item", true)]),
	cmd("datapack", "Manage data packs", undefined, [
		cmd("list", "Show data packs", [
			choice("which", ["available", "enabled"], true),
		]),
		cmd("enable", "Turn a data pack on", [text("name")]),
		cmd("disable", "Turn a data pack off", [text("name")]),
	]),
	cmd("defaultgamemode", "Set the game mode for new players", [
		choice("mode", GAME_MODES),
	]),
	cmd("deop", "Remove operator rights from a player", [player()]),
	cmd("difficulty", "Show or set the difficulty", [
		choice("level", DIFFICULTIES, true),
	]),
	cmd("effect", "Give or clear status effects", undefined, [
		cmd("give", "Give a player an effect", [
			player(),
			text("effect"),
			text("seconds", true),
			text("level", true),
		]),
		cmd("clear", "Remove effects from a player", [
			player(),
			text("effect", true),
		]),
	]),
	cmd("enchant", "Enchant the item a player holds", [
		player(),
		text("enchantment"),
		text("level", true),
	]),
	cmd("experience", "Give or set experience", undefined, [
		cmd("add", "Give experience", [
			player(),
			text("amount"),
			choice("unit", ["points", "levels"], true),
		]),
		cmd("set", "Set experience", [
			player(),
			text("amount"),
			choice("unit", ["points", "levels"], true),
		]),
		cmd("query", "Show experience", [
			player(),
			choice("unit", ["points", "levels"]),
		]),
	]),
	cmd("forceload", "Keep chunks loaded", undefined, [
		cmd("add", "Keep a chunk loaded", [text("x z")]),
		cmd("remove", "Stop keeping a chunk loaded", [text("x z")]),
		cmd("query", "Show chunks kept loaded"),
	]),
	cmd("gamemode", "Change a player's game mode", [
		choice("mode", GAME_MODES),
		player("player", true),
	]),
	cmd("gamerule", "Show or change a game rule", [
		choice("rule", JAVA_GAME_RULES),
		text("value", true),
	]),
	cmd("give", "Give a player an item", [
		player(),
		text("item"),
		text("count", true),
	]),
	cmd("help", "List commands or explain one", [text("command", true)]),
	cmd("kick", "Disconnect a player", [player(), text("reason", true)]),
	cmd("kill", "Kill a player or entities", [player("target")]),
	cmd("list", "Show who is online", [choice("detail", ["uuids"], true)]),
	cmd("locate", "Find the nearest structure, biome or point of interest", [
		choice("what", ["structure", "biome", "poi"]),
		text("name"),
	]),
	cmd("me", "Send an action message as the server", [text("action")]),
	cmd("msg", "Send a private message to a player", [player(), text("message")]),
	cmd("op", "Make a player an operator", [player()]),
	cmd("pardon", "Unban a player", [text("player")]),
	cmd("pardon-ip", "Unban an IP address", [text("address")]),
	cmd("reload", "Reload data packs and functions"),
	cmd("save-all", "Save the world to disk", [choice("mode", ["flush"], true)]),
	cmd("save-off", "Turn automatic saving off"),
	cmd("save-on", "Turn automatic saving on"),
	cmd("say", "Send a message to everyone", [text("message")]),
	cmd("scoreboard", "Manage objectives and scores", undefined, [
		cmd("objectives", "Manage objectives", [
			choice("action", ["list", "add", "remove", "setdisplay", "modify"]),
		]),
		cmd("players", "Manage scores", [
			choice("action", ["list", "get", "set", "add", "remove", "reset"]),
		]),
	]),
	cmd("seed", "Show the world seed"),
	cmd("setidletimeout", "Kick players idle for this many minutes", [
		text("minutes"),
	]),
	cmd("setworldspawn", "Set where new players appear", [text("x y z", true)]),
	cmd("spawnpoint", "Set a player's spawn point", [
		player(),
		text("x y z", true),
	]),
	cmd("spectate", "Make a player spectate another", [
		player("target"),
		player("player", true),
	]),
	cmd("stop", "Save and stop the server"),
	cmd("summon", "Spawn an entity", [text("entity"), text("x y z", true)]),
	cmd("tag", "Manage entity tags", [
		player("target"),
		choice("action", ["add", "remove", "list"]),
	]),
	cmd("team", "Manage teams", undefined, [
		cmd("list", "Show teams", [text("team", true)]),
		cmd("add", "Create a team", [text("team")]),
		cmd("remove", "Delete a team", [text("team")]),
		cmd("join", "Add a player to a team", [text("team"), player()]),
		cmd("leave", "Remove a player from their team", [player()]),
		cmd("empty", "Remove everyone from a team", [text("team")]),
	]),
	cmd("teleport", "Move a player to a place or another player", [
		player(),
		player("destination"),
	]),
	cmd("tell", "Send a private message to a player", [
		player(),
		text("message"),
	]),
	cmd("tellraw", "Send a JSON message to a player", [player(), text("json")]),
	cmd("tick", "Control the tick rate", undefined, [
		cmd("query", "Show the tick rate"),
		cmd("rate", "Set the tick rate", [text("rate")]),
		cmd("freeze", "Pause the game"),
		cmd("unfreeze", "Resume the game"),
		cmd("step", "Run a few ticks while frozen", [text("ticks", true)]),
		cmd("sprint", "Run ticks as fast as possible", [text("ticks")]),
	]),
	cmd("time", "Show or change the time", undefined, TIME_SUBS),
	cmd("title", "Show a title on a player's screen", [
		player(),
		choice("action", [
			"title",
			"subtitle",
			"actionbar",
			"clear",
			"reset",
			"times",
		]),
		text("text", true),
	]),
	cmd("tp", "Move a player to a place or another player", [
		player(),
		player("destination"),
	]),
	cmd("transfer", "Send a player to another server", [
		text("host"),
		text("port", true),
		player("player", true),
	]),
	cmd("w", "Send a private message to a player", [player(), text("message")]),
	cmd("weather", "Change the weather", [
		choice("weather", ["clear", "rain", "thunder"]),
		text("duration", true),
	]),
	cmd("whitelist", "Manage the whitelist", undefined, [
		cmd("add", "Allow a player to join", [player()]),
		cmd("remove", "Take a player off the whitelist", [player()]),
		cmd("list", "Show the whitelist"),
		cmd("on", "Turn the whitelist on"),
		cmd("off", "Turn the whitelist off"),
		cmd("reload", "Read whitelist.json again"),
	]),
	cmd("worldborder", "Manage the world border", undefined, [
		cmd("get", "Show the border size"),
		cmd("set", "Set the border size", [text("blocks"), text("seconds", true)]),
		cmd("add", "Grow or shrink the border", [
			text("blocks"),
			text("seconds", true),
		]),
		cmd("center", "Move the middle of the border", [text("x z")]),
		cmd("damage", "Set damage outside the border", [
			choice("what", ["amount", "buffer"]),
			text("value"),
		]),
		cmd("warning", "Set the border warning", [
			choice("what", ["distance", "time"]),
			text("value"),
		]),
	]),
	cmd("xp", "Give or set experience", undefined, [
		cmd("add", "Give experience", [
			player(),
			text("amount"),
			choice("unit", ["points", "levels"], true),
		]),
		cmd("set", "Set experience", [
			player(),
			text("amount"),
			choice("unit", ["points", "levels"], true),
		]),
		cmd("query", "Show experience", [
			player(),
			choice("unit", ["points", "levels"]),
		]),
	]),
];

const MINECRAFT_BEDROCK: readonly ConsoleCommandSpec[] = [
	cmd("allowlist", "Manage the allowlist", undefined, [
		cmd("add", "Allow a player to join", [player()]),
		cmd("remove", "Take a player off the allowlist", [player()]),
		cmd("list", "Show the allowlist"),
		cmd("on", "Turn the allowlist on"),
		cmd("off", "Turn the allowlist off"),
		cmd("reload", "Read allowlist.json again"),
	]),
	cmd("changesetting", "Change a server setting while it runs", [
		choice("setting", ["allow-cheats", "difficulty"]),
		text("value"),
	]),
	cmd("clear", "Empty a player's inventory", [player(), text("item", true)]),
	cmd("deop", "Remove operator rights from a player", [player()]),
	cmd("difficulty", "Set the difficulty", [choice("level", DIFFICULTIES)]),
	cmd("effect", "Give a player a status effect", [
		player(),
		text("effect"),
		text("seconds", true),
	]),
	cmd("gamemode", "Change a player's game mode", [
		choice("mode", GAME_MODES),
		player("player", true),
	]),
	cmd("gamerule", "Show or change a game rule", [
		text("rule"),
		choice("value", ON_OFF, true),
	]),
	cmd("give", "Give a player an item", [
		player(),
		text("item"),
		text("count", true),
	]),
	cmd("kick", "Disconnect a player", [player(), text("reason", true)]),
	cmd("kill", "Kill a player or entities", [player("target")]),
	cmd("list", "Show who is online"),
	cmd("me", "Send an action message as the server", [text("action")]),
	cmd("op", "Make a player an operator", [player()]),
	cmd("permission", "Manage permissions", undefined, [
		cmd("list", "Show operator permissions"),
		cmd("reload", "Read permissions.json again"),
	]),
	cmd("reload", "Reload behaviour packs and functions"),
	cmd("save", "Control saving for backups", undefined, [
		cmd("hold", "Pause writes so the world can be copied"),
		cmd("query", "Check that the world is ready to copy"),
		cmd("resume", "Turn writes back on"),
	]),
	cmd("say", "Send a message to everyone", [text("message")]),
	cmd("setmaxplayers", "Set how many players may join", [text("count")]),
	cmd("setworldspawn", "Set where new players appear", [text("x y z", true)]),
	cmd("spawnpoint", "Set a player's spawn point", [
		player(),
		text("x y z", true),
	]),
	cmd("stop", "Save and stop the server"),
	cmd("summon", "Spawn an entity", [text("entity"), text("x y z", true)]),
	cmd("tell", "Send a private message to a player", [
		player(),
		text("message"),
	]),
	cmd("tellraw", "Send a JSON message to a player", [player(), text("json")]),
	cmd("time", "Show or change the time", undefined, TIME_SUBS),
	cmd("title", "Show a title on a player's screen", [
		player(),
		choice("action", ["title", "subtitle", "actionbar", "clear", "reset"]),
		text("text", true),
	]),
	cmd("tp", "Move a player to a place or another player", [
		player(),
		player("destination"),
	]),
	cmd("weather", "Change the weather", [
		choice("weather", ["clear", "rain", "thunder"]),
		text("duration", true),
	]),
	cmd("xp", "Give a player experience", [text("amount"), player()]),
];

const SOURCE_COMMON: readonly ConsoleCommandSpec[] = [
	cmd("addip", "Ban an IP address", [text("minutes"), text("address")]),
	cmd("banid", "Ban a player by user id or Steam ID", [
		text("minutes"),
		text("id"),
		choice("then", ["kick"], true),
	]),
	cmd("changelevel", "Change the map", [text("map")]),
	cmd("exec", "Run a config file", [text("file")]),
	cmd("hostname", "Show or set the server name", [text("name", true)]),
	cmd("kick", "Disconnect a player by name", [player()]),
	cmd("kickid", "Disconnect a player by user id", [
		text("userid"),
		text("reason", true),
	]),
	cmd("listid", "Show banned Steam IDs"),
	cmd("listip", "Show banned IP addresses"),
	cmd("maps", "List maps that match a pattern", [text("pattern")]),
	cmd("mp_restartgame", "Restart the round after this many seconds", [
		text("seconds"),
	]),
	cmd("mp_timelimit", "Show or set the map time limit in minutes", [
		text("minutes", true),
	]),
	cmd("removeid", "Unban a Steam ID", [text("id")]),
	cmd("removeip", "Unban an IP address", [text("address")]),
	cmd("say", "Send a message to everyone", [text("message")]),
	cmd("stats", "Show CPU, traffic and uptime"),
	cmd("status", "Show the map and who is connected"),
	cmd("sv_cheats", "Turn cheats on or off", [choice("value", ZERO_ONE, true)]),
	cmd("sv_password", "Show or set the join password", [text("password", true)]),
	cmd("users", "List connected users"),
	cmd("writeid", "Save banned Steam IDs to banned_user.cfg"),
	cmd("writeip", "Save banned IP addresses to banned_ip.cfg"),
];

const TF2_EXTRA: readonly ConsoleCommandSpec[] = [
	cmd("mp_scrambleteams", "Scramble the teams and restart the round"),
	cmd("mp_tournament", "Turn tournament mode on or off", [
		choice("value", ZERO_ONE, true),
	]),
	cmd("mp_winlimit", "Show or set the rounds needed to win", [
		text("rounds", true),
	]),
	cmd("nextlevel", "Set the map that comes next", [text("map")]),
	cmd("sv_alltalk", "Let both teams hear each other", [
		choice("value", ZERO_ONE, true),
	]),
	cmd("tf_bot_add", "Add bots", [text("count", true)]),
	cmd("tf_bot_kick", "Remove bots", [text("name")]),
];

const CS2_EXTRA: readonly ConsoleCommandSpec[] = [
	cmd("bot_add", "Add a bot"),
	cmd("bot_kick", "Remove all bots"),
	cmd("bot_quota", "Set how many bots fill the server", [text("count")]),
	cmd("game_mode", "Set the game mode number", [text("mode")]),
	cmd("game_type", "Set the game type number", [text("type")]),
	cmd("host_workshop_map", "Load a workshop map", [text("id")]),
	cmd("map", "Load a map", [text("map")]),
	cmd("mp_maxrounds", "Show or set the rounds per match", [
		text("rounds", true),
	]),
	cmd("mp_warmup_end", "End the warmup"),
	cmd("mp_warmup_start", "Start a warmup"),
];

const byName = (a: ConsoleCommandSpec, b: ConsoleCommandSpec) =>
	a.name.localeCompare(b.name);

const TF2 = [...SOURCE_COMMON, ...TF2_EXTRA].sort(byName);
const CS2 = [...SOURCE_COMMON, ...CS2_EXTRA].sort(byName);

/** The commands autocomplete knows for a game. */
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

export type ConsoleSuggestionKind = "command" | "player" | "value";

export interface ConsoleSuggestion {
	hint: string | null;
	kind: ConsoleSuggestionKind;
	/** Whether a space follows, because the command needs more after it. */
	more: boolean;
	/** Text that replaces the word being typed. */
	value: string;
}

export interface ConsoleCompletion {
	/** Where the word being completed starts in the input. */
	from: number;
	items: ConsoleSuggestion[];
	/** The command typed so far with its arguments, e.g. "gamemode <mode> [player]". */
	usage: string | null;
	/** One-line hint of the command typed so far. */
	usageHint: string | null;
}

const NO_COMPLETION: ConsoleCompletion = {
	from: 0,
	items: [],
	usage: null,
	usageHint: null,
};

/** Suggestions shown at once. */
export const CONSOLE_SUGGESTION_LIMIT = 8;

const WHITESPACE = /\s/;
const LEADING_SPACE = /^\s*/;

function argLabel(arg: ConsoleArg): string {
	return arg.optional ? `[${arg.name}]` : `<${arg.name}>`;
}

/** "whitelist <add|remove|…>" or "gamemode <mode> [player]". */
export function consoleUsage(
	path: readonly string[],
	spec: ConsoleCommandSpec
): string {
	const parts = [...path];
	if (spec.subs?.length) {
		parts.push(`<${spec.subs.map((sub) => sub.name).join("|")}>`);
	}
	for (const arg of spec.args ?? []) {
		parts.push(argLabel(arg));
	}
	return parts.join(" ");
}

function isRequired(arg: ConsoleArg | undefined): boolean {
	return arg !== undefined && !arg.optional;
}

function needsMore(spec: ConsoleCommandSpec): boolean {
	return Boolean(spec.subs?.length) || isRequired(spec.args?.[0]);
}

function commandItems(
	specs: readonly ConsoleCommandSpec[],
	partial: string
): ConsoleSuggestion[] {
	const lower = partial.toLowerCase();
	return specs
		.filter((spec) => spec.name.startsWith(lower))
		.map((spec) => ({
			hint: spec.hint,
			kind: "command" as const,
			more: needsMore(spec),
			value: spec.name,
		}));
}

/** A name with a space needs quotes to stay one argument. */
function quoteName(name: string): string {
	return WHITESPACE.test(name) ? `"${name}"` : name;
}

function valueItems(
	values: readonly string[],
	partial: string,
	kind: ConsoleSuggestionKind,
	more: boolean
): ConsoleSuggestion[] {
	const lower = partial.toLowerCase();
	const starts: ConsoleSuggestion[] = [];
	const contains: ConsoleSuggestion[] = [];
	for (const value of values) {
		const at = value.toLowerCase().indexOf(lower);
		if (at === -1) {
			continue;
		}
		const item = {
			hint: kind === "player" ? "Online" : null,
			kind,
			more,
			value: kind === "player" ? quoteName(value) : value,
		};
		// Names also match in the middle: "eve" finds "Steve".
		if (at === 0) {
			starts.push(item);
		} else if (kind === "player") {
			contains.push(item);
		}
	}
	return [...starts, ...contains];
}

interface Token {
	start: number;
	text: string;
}

function tokenize(input: string): Token[] {
	const tokens: Token[] = [];
	let start = -1;
	for (let index = 0; index <= input.length; index += 1) {
		const boundary =
			index === input.length || WHITESPACE.test(input[index] ?? "");
		if (boundary && start !== -1) {
			tokens.push({ start, text: input.slice(start, index) });
			start = -1;
		} else if (!boundary && start === -1) {
			start = index;
		}
	}
	return tokens;
}

interface TreePosition {
	/** Values typed after the last fixed word. */
	argIndex: number;
	/** The fixed words so far: the command and its sub-commands. */
	path: string[];
	/** Null while no command is finished yet. */
	spec: ConsoleCommandSpec | null;
}

/**
 * Walk the finished words down the command tree. Null when a word is not a
 * command (or sub-command) the list knows.
 */
function walkCommandTree(
	done: readonly Token[],
	specs: readonly ConsoleCommandSpec[]
): TreePosition | null {
	let spec: ConsoleCommandSpec | null = null;
	const path: string[] = [];
	let argIndex = 0;
	for (const token of done) {
		// Fixed words come first: the command itself, then its sub-commands.
		const options: readonly ConsoleCommandSpec[] | undefined =
			spec === null ? specs : spec.subs;
		if (options?.length) {
			const word = token.text.toLowerCase();
			const next: ConsoleCommandSpec | undefined = options.find(
				(candidate) => candidate.name === word
			);
			if (!next) {
				return null;
			}
			spec = next;
			path.push(next.name);
		} else {
			argIndex += 1;
		}
	}
	return { argIndex, path, spec };
}

/**
 * Suggestions for the word at the end of `input`: command names first, then
 * the fixed words and values of the command, with online player names
 * where a player goes. A leading "/" is accepted and ignored.
 */
export function completeConsoleInput(
	input: string,
	specs: readonly ConsoleCommandSpec[],
	players: readonly string[] = [],
	limit: number = CONSOLE_SUGGESTION_LIMIT
): ConsoleCompletion {
	const lead = LEADING_SPACE.exec(input)?.[0].length ?? 0;
	const offset = input[lead] === "/" ? lead + 1 : lead;
	const body = input.slice(offset);
	if (!body.trim()) {
		return NO_COMPLETION;
	}
	const tokens = tokenize(body);
	const endsWithSpace = WHITESPACE.test(body.at(-1) ?? "");
	const partial = endsWithSpace ? "" : (tokens.at(-1)?.text ?? "");
	const done = endsWithSpace ? tokens : tokens.slice(0, -1);
	const from =
		offset + (endsWithSpace ? body.length : (tokens.at(-1)?.start ?? 0));

	const walked = walkCommandTree(done, specs);
	if (walked === null) {
		// Not a command this list knows: nothing to offer.
		return { ...NO_COMPLETION, from };
	}
	const { argIndex, path, spec } = walked;

	if (spec === null) {
		const items = commandItems(specs, partial).filter(
			(item) => item.more || item.value !== partial.toLowerCase()
		);
		const exact = specs.find((entry) => entry.name === partial.toLowerCase());
		return {
			from,
			items: items.slice(0, limit),
			usage: exact ? consoleUsage([exact.name], exact) : null,
			usageHint: exact?.hint ?? null,
		};
	}

	const usage = consoleUsage(path, spec);
	const usageHint = spec.hint;
	if (spec.subs?.length) {
		const items = commandItems(spec.subs, partial).filter(
			(item) => item.more || item.value !== partial.toLowerCase()
		);
		return { from, items: items.slice(0, limit), usage, usageHint };
	}
	const args = spec.args ?? [];
	const arg = args[argIndex];
	if (!arg || arg.kind === "text") {
		return { from, items: [], usage, usageHint };
	}
	const more = isRequired(args[argIndex + 1]);
	const items =
		arg.kind === "player"
			? valueItems(players, partial, "player", more)
			: valueItems(arg.choices ?? [], partial, "value", more);
	return {
		from,
		items: items
			.filter((item) => item.more || item.value !== partial)
			.slice(0, limit),
		usage,
		usageHint,
	};
}

/** The input after taking a suggestion. */
export function applyConsoleSuggestion(
	input: string,
	completion: Pick<ConsoleCompletion, "from">,
	suggestion: Pick<ConsoleSuggestion, "more" | "value">
): string {
	return `${input.slice(0, completion.from)}${suggestion.value}${suggestion.more ? " " : ""}`;
}
