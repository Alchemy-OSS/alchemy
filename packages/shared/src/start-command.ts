import { splitStartup } from "./egg-startup";
import { launchArgsProblems } from "./game-template-launch";

/**
 * The start command a customer types for the bring-your-own game
 * (`./games-custom`): a program in the server folder and its arguments,
 * written on one line the way a Pterodactyl egg writes its start line.
 *
 * It is split into arguments with the egg rules (`./egg-startup`: plain
 * words, quotes around plain words, `{{SERVER_PORT}}` becomes
 * `{{PORT_game}}`) and every argument must pass the launch line rules of
 * the game templates (`./game-template-launch`: the program is `./name`
 * inside the server folder, no shell character, no unknown placeholder).
 * The control plane writes the arguments into the runner's launch env,
 * one per line, and the runner starts them with `exec`. No shell ever
 * reads the command.
 *
 * A leaf: it knows nothing of the game registry.
 */

/** The ports of the bring-your-own game, usable as `{{PORT_<name>}}`. */
export const START_COMMAND_PORTS = ["game", "query"] as const;

/** What a start command may hold besides plain words. */
export const START_COMMAND_PLACEHOLDERS = [
	"{{PORT_game}}",
	"{{PORT_query}}",
	"{{MEMORY_MB}}",
	"{{HEAP_MB}}",
] as const;

export type StartCommandSplit =
	| { args: string[]; ok: true }
	| { ok: false; reason: string };

const LAUNCH_ARGUMENT = /^launch argument (\d+)/;
const UNKNOWN_PLACEHOLDER = /\{\{(\w+)\}\} is not a variable of the game$/;
const UNKNOWN_PORT = /no port is named "(\w*)"$/;
const KNOWN = START_COMMAND_PLACEHOLDERS.join(", ");

/** A launch line problem in the words of the start command field. */
function customerText(problem: string): string {
	const unknown = UNKNOWN_PLACEHOLDER.exec(problem);
	if (unknown) {
		return `{{${unknown[1]}}} is not filled in by Alchemy. Use ${KNOWN} or write the value itself`;
	}
	if (UNKNOWN_PORT.test(problem)) {
		return `Only ${START_COMMAND_PLACEHOLDERS[0]} and ${START_COMMAND_PLACEHOLDERS[1]} are ports of this server`;
	}
	return problem
		.replace(LAUNCH_ARGUMENT, "Word $1")
		.replaceAll("the data folder", "the server folder")
		.replace("the launch line", "the start command");
}

/**
 * The arguments of a start command, or why it is refused. The reason is
 * written for the person who typed the command.
 */
export function splitStartCommand(value: string): StartCommandSplit {
	const split = splitStartup(value.trim());
	if (!split.ok) {
		return {
			ok: false,
			reason: `Use plain words only, no shell: ${split.reason.replace("the start line has ", "")}`,
		};
	}
	const problems = launchArgsProblems(split.args, {
		portNames: new Set(START_COMMAND_PORTS),
		variableKeys: new Set(),
	});
	const [first] = problems;
	return first === undefined
		? { args: split.args, ok: true }
		: { ok: false, reason: customerText(first) };
}

/** Why a start command is refused, or null when it is fine. */
export function startCommandIssue(value: string): string | null {
	const split = splitStartCommand(value);
	return split.ok ? null : split.reason;
}
