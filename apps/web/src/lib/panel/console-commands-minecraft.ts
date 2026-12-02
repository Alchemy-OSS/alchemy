import {
	type ConsoleCommandSpec,
	choice,
	cmd,
	commandTable,
	player,
	SAY,
	text,
} from "./console-command-spec";

/** Console commands of Minecraft Java and Bedrock servers. */

const GAME_MODES = ["survival", "creative", "adventure", "spectator"];
const DIFFICULTIES = ["peaceful", "easy", "normal", "hard"];
const TIMES = ["day", "noon", "night", "midnight"];
const ON_OFF = ["true", "false"];
const TITLE_ACTIONS = ["title", "subtitle", "actionbar", "clear", "reset"];
const ADVANCEMENT_SCOPES = ["everything", "only", "from", "through", "until"];
const XP_UNITS = ["points", "levels"];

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

const POSITION = text("x y z", true);

const privateMessage = (name: string) =>
	cmd(name, "Send a private message to a player", [player(), text("message")]);

const teleport = (name: string) =>
	cmd(name, "Move a player to a place or another player", [
		player(),
		player("destination"),
	]);

const title = (actions: readonly string[]) =>
	cmd("title", "Show a title on a player's screen", [
		player(),
		choice("action", actions),
		text("text", true),
	]);

/** Java's whitelist and Bedrock's allowlist take the same words. */
const accessList = (list: "allowlist" | "whitelist") =>
	cmd(list, `Manage the ${list}`, undefined, [
		cmd("add", "Allow a player to join", [player()]),
		cmd("remove", `Take a player off the ${list}`, [player()]),
		cmd("list", `Show the ${list}`),
		cmd("on", `Turn the ${list} on`),
		cmd("off", `Turn the ${list} off`),
		cmd("reload", `Read ${list}.json again`),
	]);

/** `experience` and its short form `xp` on Java. */
const experience = (name: string) =>
	cmd(name, "Give or set experience", undefined, [
		cmd("add", "Give experience", [
			player(),
			text("amount"),
			choice("unit", XP_UNITS, true),
		]),
		cmd("set", "Set experience", [
			player(),
			text("amount"),
			choice("unit", XP_UNITS, true),
		]),
		cmd("query", "Show experience", [player(), choice("unit", XP_UNITS)]),
	]);

const advancementChange = (name: string, hint: string) =>
	cmd(name, hint, [player(), choice("which", ADVANCEMENT_SCOPES)]);

const borderChange = (name: string, hint: string) =>
	cmd(name, hint, [text("blocks"), text("seconds", true)]);

/** Commands that read the same on Java and Bedrock. */
const MINECRAFT_COMMON: readonly ConsoleCommandSpec[] = [
	cmd("clear", "Empty a player's inventory", [player(), text("item", true)]),
	cmd("deop", "Remove operator rights from a player", [player()]),
	cmd("gamemode", "Change a player's game mode", [
		choice("mode", GAME_MODES),
		player("player", true),
	]),
	cmd("give", "Give a player an item", [
		player(),
		text("item"),
		text("count", true),
	]),
	cmd("kick", "Disconnect a player", [player(), text("reason", true)]),
	cmd("kill", "Kill a player or entities", [player("target")]),
	cmd("me", "Send an action message as the server", [text("action")]),
	cmd("op", "Make a player an operator", [player()]),
	SAY,
	cmd("setworldspawn", "Set where new players appear", [POSITION]),
	cmd("spawnpoint", "Set a player's spawn point", [player(), POSITION]),
	cmd("stop", "Save and stop the server"),
	cmd("summon", "Spawn an entity", [text("entity"), POSITION]),
	privateMessage("tell"),
	cmd("tellraw", "Send a JSON message to a player", [player(), text("json")]),
	cmd("time", "Show or change the time", undefined, [
		cmd("set", "Set the time of day", [choice("time", TIMES)]),
		cmd("add", "Move the time forward", [text("ticks")]),
		cmd("query", "Show the time", [
			choice("clock", ["daytime", "gametime", "day"]),
		]),
	]),
	teleport("tp"),
	cmd("weather", "Change the weather", [
		choice("weather", ["clear", "rain", "thunder"]),
		text("duration", true),
	]),
];

const JAVA_ONLY: readonly ConsoleCommandSpec[] = [
	cmd("advancement", "Give or take advancements", undefined, [
		advancementChange("grant", "Give advancements to a player"),
		advancementChange("revoke", "Take advancements from a player"),
	]),
	cmd("ban", "Ban a player", [player(), text("reason", true)]),
	cmd("ban-ip", "Ban an IP address", [text("address"), text("reason", true)]),
	cmd("banlist", "Show who is banned", [
		choice("list", ["players", "ips"], true),
	]),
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
	experience("experience"),
	cmd("forceload", "Keep chunks loaded", undefined, [
		cmd("add", "Keep a chunk loaded", [text("x z")]),
		cmd("remove", "Stop keeping a chunk loaded", [text("x z")]),
		cmd("query", "Show chunks kept loaded"),
	]),
	cmd("gamerule", "Show or change a game rule", [
		choice("rule", JAVA_GAME_RULES),
		text("value", true),
	]),
	cmd("help", "List commands or explain one", [text("command", true)]),
	cmd("list", "Show who is online", [choice("detail", ["uuids"], true)]),
	cmd("locate", "Find the nearest structure, biome or point of interest", [
		choice("what", ["structure", "biome", "poi"]),
		text("name"),
	]),
	privateMessage("msg"),
	cmd("pardon", "Unban a player", [text("player")]),
	cmd("pardon-ip", "Unban an IP address", [text("address")]),
	cmd("reload", "Reload data packs and functions"),
	cmd("save-all", "Save the world to disk", [choice("mode", ["flush"], true)]),
	cmd("save-off", "Turn automatic saving off"),
	cmd("save-on", "Turn automatic saving on"),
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
	cmd("spectate", "Make a player spectate another", [
		player("target"),
		player("player", true),
	]),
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
	teleport("teleport"),
	cmd("tick", "Control the tick rate", undefined, [
		cmd("query", "Show the tick rate"),
		cmd("rate", "Set the tick rate", [text("rate")]),
		cmd("freeze", "Pause the game"),
		cmd("unfreeze", "Resume the game"),
		cmd("step", "Run a few ticks while frozen", [text("ticks", true)]),
		cmd("sprint", "Run ticks as fast as possible", [text("ticks")]),
	]),
	title([...TITLE_ACTIONS, "times"]),
	cmd("transfer", "Send a player to another server", [
		text("host"),
		text("port", true),
		player("player", true),
	]),
	privateMessage("w"),
	accessList("whitelist"),
	cmd("worldborder", "Manage the world border", undefined, [
		cmd("get", "Show the border size"),
		borderChange("set", "Set the border size"),
		borderChange("add", "Grow or shrink the border"),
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
	experience("xp"),
];

const BEDROCK_ONLY: readonly ConsoleCommandSpec[] = [
	accessList("allowlist"),
	cmd("changesetting", "Change a server setting while it runs", [
		choice("setting", ["allow-cheats", "difficulty"]),
		text("value"),
	]),
	cmd("difficulty", "Set the difficulty", [choice("level", DIFFICULTIES)]),
	cmd("effect", "Give a player a status effect", [
		player(),
		text("effect"),
		text("seconds", true),
	]),
	cmd("gamerule", "Show or change a game rule", [
		text("rule"),
		choice("value", ON_OFF, true),
	]),
	cmd("list", "Show who is online"),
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
	cmd("setmaxplayers", "Set how many players may join", [text("count")]),
	title(TITLE_ACTIONS),
	cmd("xp", "Give a player experience", [text("amount"), player()]),
];

export const MINECRAFT_JAVA = commandTable(MINECRAFT_COMMON, JAVA_ONLY);
export const MINECRAFT_BEDROCK = commandTable(MINECRAFT_COMMON, BEDROCK_ONLY);
