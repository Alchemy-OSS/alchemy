import type { QuickCommand } from "./games";

/**
 * Quick commands shown under the console input, per game definition
 * (`GameDefinition.quickCommands`). A command is sent as it is, or it is a
 * template where the user fills in {@link QUICK_COMMAND_ARG} first.
 *
 * The lists of the four first games are the ones the web panel had in
 * `apps/web/src/lib/panel/game-helpers.ts`, unchanged. This file imports
 * only types from `./games`, so the definitions can use the lists.
 */

/** Placeholder the user's input replaces in a quick command. */
export const QUICK_COMMAND_ARG = "{arg}";

const SAY: QuickCommand = {
	argPlaceholder: "message",
	command: `say ${QUICK_COMMAND_ARG}`,
	label: "say",
};

export const MINECRAFT_JAVA_QUICK_COMMANDS: QuickCommand[] = [
	{ command: "list", label: "list" },
	{ command: "save-all", label: "save-all" },
	{
		argPlaceholder: "player",
		command: `whitelist add ${QUICK_COMMAND_ARG}`,
		label: "whitelist add",
	},
	{
		argPlaceholder: "player",
		command: `op ${QUICK_COMMAND_ARG}`,
		label: "op",
	},
	SAY,
	{ command: "time set day", label: "time set day" },
	{ command: "weather clear", label: "weather clear" },
	{ command: "tps", label: "tps" },
];

export const MINECRAFT_BEDROCK_QUICK_COMMANDS: QuickCommand[] = [
	{ command: "list", label: "list" },
	{
		argPlaceholder: "player",
		command: `allowlist add ${QUICK_COMMAND_ARG}`,
		label: "allowlist add",
	},
	{
		argPlaceholder: "player",
		command: `op ${QUICK_COMMAND_ARG}`,
		label: "op",
	},
	SAY,
	{ command: "time set day", label: "time set day" },
	{ command: "weather clear", label: "weather clear" },
];

/** Team Fortress 2 (and the base of Counter-Strike 2). */
export const TF2_QUICK_COMMANDS: QuickCommand[] = [
	{ command: "status", label: "status" },
	{
		argPlaceholder: "map",
		command: `changelevel ${QUICK_COMMAND_ARG}`,
		label: "changelevel",
	},
	SAY,
	{ command: "mp_restartgame 1", label: "restart round" },
	{ command: "users", label: "users" },
	{ command: "maps *", label: "maps" },
];

export const CS2_QUICK_COMMANDS: QuickCommand[] = [
	...TF2_QUICK_COMMANDS,
	{ command: "mp_warmup_end", label: "end warmup" },
	{
		argPlaceholder: "0|1|2",
		command: `bot_quota ${QUICK_COMMAND_ARG}`,
		label: "bot_quota",
	},
];

/**
 * Source engine console commands that do not depend on the game: used by
 * the Source games added after TF2 and CS2 (no round restart, which is a
 * game rule of TF2 and Counter-Strike).
 */
export const SOURCE_QUICK_COMMANDS: QuickCommand[] = [
	{ command: "status", label: "status" },
	{
		argPlaceholder: "map",
		command: `changelevel ${QUICK_COMMAND_ARG}`,
		label: "changelevel",
	},
	SAY,
	{ command: "users", label: "users" },
	{ command: "maps *", label: "maps" },
];

/** Terraria's server console (`playing`, `save`, `say`, `kick`). */
export const TERRARIA_QUICK_COMMANDS: QuickCommand[] = [
	{ command: "playing", label: "playing" },
	{ command: "save", label: "save" },
	SAY,
	{
		argPlaceholder: "player",
		command: `kick ${QUICK_COMMAND_ARG}`,
		label: "kick",
	},
];
