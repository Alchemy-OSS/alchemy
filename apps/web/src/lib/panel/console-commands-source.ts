import {
	type ConsoleCommandSpec,
	choice,
	cmd,
	commandTable,
	player,
	SAY,
	text,
} from "./console-command-spec";

/** Console commands of Source engine servers (TF2 and CS2). */

/** A server variable that is switched with 0 or 1. */
const SWITCH = choice("value", ["0", "1"], true);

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
	SAY,
	cmd("stats", "Show CPU, traffic and uptime"),
	cmd("status", "Show the map and who is connected"),
	cmd("sv_cheats", "Turn cheats on or off", [SWITCH]),
	cmd("sv_password", "Show or set the join password", [text("password", true)]),
	cmd("users", "List connected users"),
	cmd("writeid", "Save banned Steam IDs to banned_user.cfg"),
	cmd("writeip", "Save banned IP addresses to banned_ip.cfg"),
];

const TF2_ONLY: readonly ConsoleCommandSpec[] = [
	cmd("mp_scrambleteams", "Scramble the teams and restart the round"),
	cmd("mp_tournament", "Turn tournament mode on or off", [SWITCH]),
	cmd("mp_winlimit", "Show or set the rounds needed to win", [
		text("rounds", true),
	]),
	cmd("nextlevel", "Set the map that comes next", [text("map")]),
	cmd("sv_alltalk", "Let both teams hear each other", [SWITCH]),
	cmd("tf_bot_add", "Add bots", [text("count", true)]),
	cmd("tf_bot_kick", "Remove bots", [text("name")]),
];

const CS2_ONLY: readonly ConsoleCommandSpec[] = [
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

export const TF2 = commandTable(SOURCE_COMMON, TF2_ONLY);
export const CS2 = commandTable(SOURCE_COMMON, CS2_ONLY);
