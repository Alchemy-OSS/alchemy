/**
 * The shape of a console command, the builders every game's command list is
 * written with, and the commands that read the same in every game.
 *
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

export const player = (name = "player", optional = false): ConsoleArg => ({
	kind: "player",
	name,
	optional,
});
export const text = (name: string, optional = false): ConsoleArg => ({
	kind: "text",
	name,
	optional,
});
export const choice = (
	name: string,
	choices: readonly string[],
	optional = false
): ConsoleArg => ({ choices, kind: "choice", name, optional });

export const cmd = (
	name: string,
	hint: string,
	args?: readonly ConsoleArg[],
	subs?: readonly ConsoleCommandSpec[]
): ConsoleCommandSpec => ({ args, hint, name, subs });

/** One game's list: its groups joined and sorted by name, as autocomplete shows them. */
export function commandTable(
	...groups: readonly (readonly ConsoleCommandSpec[])[]
): readonly ConsoleCommandSpec[] {
	return groups.flat().sort((a, b) => a.name.localeCompare(b.name));
}

/** `say` broadcasts a line to everyone in Minecraft and in Source games alike. */
export const SAY = cmd("say", "Send a message to everyone", [text("message")]);
