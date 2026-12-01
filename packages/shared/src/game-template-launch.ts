import { LAUNCH_ARGS_ENV } from "./game-template-runner";

/**
 * The launch line of a game that runs in the steam runner: a list of
 * arguments, the program first. An argument may hold `{{KEY}}` for a
 * variable of the game, `{{PORT_<name>}}`, `{{MEMORY_MB}}` and
 * `{{HEAP_MB}}`. The control plane fills the variables in, writes the line
 * into one env variable (one argument per line) and the runner starts it
 * with `exec`. Nothing is ever given to a shell to parse.
 *
 * This file is a leaf: the value check of a filled in variable
 * (`isLaunchArgValue` of `./games`) is passed in by the caller.
 */

/** Most arguments a launch line may have. */
export const MAX_LAUNCH_ARGS = 64;
/** Longest launch argument as it is written in a template. */
export const LAUNCH_ARG_MAX_CHARS = 256;

/** `{{NAME}}` in a launch argument. */
const LAUNCH_PLACEHOLDER = /\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g;
/**
 * What a launch argument may contain outside its placeholders: the same
 * characters a launch argument value may have, with a leading `+` or `-`
 * allowed. So no whitespace, quote, backslash, `$`, backtick, `;`, `&`,
 * `|`, `<`, `>`, brace, bracket, glob or control character.
 */
const LAUNCH_FIXED_TEXT = /^[A-Za-z0-9_.:@,=/%^+-]*$/;
/**
 * The program of a launch line: a path below the data folder that starts
 * with `./`. No segment starts with a dot, so `..` cannot leave the folder.
 */
const LAUNCH_PROGRAM =
	/^\.\/[A-Za-z0-9_+-][A-Za-z0-9_.+-]*(?:\/[A-Za-z0-9_+-][A-Za-z0-9_.+-]*)*$/;
/** A launch argument that is only a flag name (`+map`, `-port`). */
const LAUNCH_FLAG_WORD = /^[+-][A-Za-z_][A-Za-z0-9_.]*$/;
const PORT_PLACEHOLDER_PREFIX = "PORT_";
/** Placeholders the control plane fills in itself. */
const BUILT_IN_PLACEHOLDERS: readonly string[] = ["MEMORY_MB", "HEAP_MB"];

/** Whether a placeholder name is one the control plane fills in itself. */
export function isBuiltInPlaceholder(name: string): boolean {
	return (
		BUILT_IN_PLACEHOLDERS.includes(name) ||
		name.startsWith(PORT_PLACEHOLDER_PREFIX)
	);
}

/** Names of the `{{NAME}}` placeholders of a launch argument, in order. */
export function launchPlaceholders(arg: string): string[] {
	return [...arg.matchAll(LAUNCH_PLACEHOLDER)].map((match) => match[1] ?? "");
}

/** A launch argument with its placeholders taken out. */
export function launchFixedText(arg: string): string {
	return arg.replace(LAUNCH_PLACEHOLDER, "");
}

/** Whether a launch argument is only a flag name, with no value in it. */
export function isLaunchFlagWord(arg: string): boolean {
	return LAUNCH_FLAG_WORD.test(arg);
}

/** Whether a launch argument is exactly one placeholder (`{{MAP}}`). */
export function isBarePlaceholder(arg: string): boolean {
	const names = launchPlaceholders(arg);
	return names.length === 1 && arg === `{{${names[0]}}}`;
}

export interface LaunchContext {
	/** Names of the ports of the game (`game`, `query`). */
	portNames: ReadonlySet<string>;
	/** Keys of the variables of the game. */
	variableKeys: ReadonlySet<string>;
}

function placeholderProblem(name: string, context: LaunchContext) {
	if (name.startsWith(PORT_PLACEHOLDER_PREFIX)) {
		const port = name.slice(PORT_PLACEHOLDER_PREFIX.length);
		return context.portNames.has(port) ? null : `no port is named "${port}"`;
	}
	if (BUILT_IN_PLACEHOLDERS.includes(name) || context.variableKeys.has(name)) {
		return null;
	}
	return `{{${name}}} is not a variable of the game`;
}

function launchArgProblems(
	arg: string,
	index: number,
	context: LaunchContext
): string[] {
	const where = `launch argument ${index + 1}`;
	const problems: string[] = [];
	if (arg.length === 0 || arg.length > LAUNCH_ARG_MAX_CHARS) {
		problems.push(`${where} must have 1 to ${LAUNCH_ARG_MAX_CHARS} characters`);
	}
	if (!LAUNCH_FIXED_TEXT.test(launchFixedText(arg))) {
		problems.push(
			`${where} has a character that is not allowed (only letters, digits and _ . : @ , = / % ^ + - around {{NAME}} placeholders)`
		);
	}
	for (const name of launchPlaceholders(arg)) {
		const problem = placeholderProblem(name, context);
		if (problem) {
			problems.push(`${where}: ${problem}`);
		}
	}
	if (index === 0 && !LAUNCH_PROGRAM.test(arg)) {
		problems.push(
			`${where} must be a program inside the data folder, written as ./name, with no placeholder`
		);
	}
	return problems;
}

/**
 * Why a launch line is not acceptable, or an empty list. Checks the fixed
 * text of every argument (no shell metacharacter, no whitespace), that the
 * first argument is a program below the data folder, and that every
 * placeholder is a port, a built-in or a variable of the game.
 */
export function launchArgsProblems(
	args: readonly string[],
	context: LaunchContext
): string[] {
	const problems: string[] = [];
	if (args.length === 0 || args.length > MAX_LAUNCH_ARGS) {
		problems.push(
			`the launch line must have 1 to ${MAX_LAUNCH_ARGS} arguments`
		);
	}
	for (const [index, arg] of args.entries()) {
		problems.push(...launchArgProblems(arg, index, context));
	}
	const used = new Set(args.flatMap((arg) => launchPlaceholders(arg)));
	for (const key of context.variableKeys) {
		if (!used.has(key)) {
			problems.push(`variable ${key} is not used in the launch line`);
		}
	}
	return problems;
}

/** Whether a value may be put into a launch argument (`isLaunchArgValue`). */
export type LaunchValueCheck = (value: string) => boolean;

/** The fields of a variable the launch rules read. */
interface LaunchVariable {
	default: string;
	envValues?: Record<string, string>;
	forceEmpty?: boolean;
	key: string;
	launchArg?: unknown;
	launchValue?: boolean;
	options?: string[];
}

/** The fields of a game definition the launch rules read. */
interface LaunchDefinition {
	env: Record<string, string>;
	launchArgs?: readonly string[];
	ports: readonly { name: string }[];
	variables: readonly LaunchVariable[];
}

/** What a variable of a game with `launchArgs` may put into the launch line. */
function launchVariableProblems(
	variable: LaunchVariable,
	isValue: LaunchValueCheck
): string[] {
	const problems: string[] = [];
	if (variable.launchArg || variable.forceEmpty) {
		problems.push("launchArg and forceEmpty cannot be used with launchArgs");
	}
	if (variable.launchValue !== true) {
		problems.push("a variable of a game with launchArgs needs launchValue");
	}
	const mapped = (value: string) => variable.envValues?.[value] ?? value;
	const values = [
		variable.default,
		...(variable.options ?? []),
		...Object.keys(variable.envValues ?? {}),
	].map(mapped);
	if (values.some((value) => value !== "" && !isValue(value))) {
		problems.push("a default or an option does not fit a launch argument");
	}
	return problems;
}

/**
 * Rules for the launch line of a game definition that runs in the steam
 * runner, or an empty list for a game without `launchArgs`.
 */
export function launchDefinitionProblems(
	game: LaunchDefinition,
	isValue: LaunchValueCheck
): string[] {
	if (!game.launchArgs) {
		return [];
	}
	const problems = launchArgsProblems(game.launchArgs, {
		portNames: new Set(game.ports.map((port) => port.name)),
		variableKeys: new Set(game.variables.map((variable) => variable.key)),
	});
	if (LAUNCH_ARGS_ENV in game.env) {
		problems.push(`${LAUNCH_ARGS_ENV} is written by the control plane`);
	}
	for (const variable of game.variables) {
		for (const problem of launchVariableProblems(variable, isValue)) {
			problems.push(`${variable.key}: ${problem}`);
		}
	}
	return problems;
}

/** How {@link composeLaunchLine} checks a value and refuses a bad one. */
export interface LaunchValueGuard {
	readonly isValue: LaunchValueCheck;
	/** Throws for the variable `key`. The message must not hold the value. */
	readonly refuse: (key: string) => never;
}

/**
 * One launch argument with the values of its variables filled in, or null
 * when one of them is empty. A value the guard does not accept is refused:
 * it could hold a line break, which ends an argument.
 */
function filledLaunchArg(
	arg: string,
	keys: readonly string[],
	values: ReadonlyMap<string, string>,
	guard: LaunchValueGuard
): string | null {
	let filled = arg;
	for (const key of keys) {
		const value = values.get(key) ?? "";
		if (value === "") {
			return null;
		}
		if (!guard.isValue(value)) {
			guard.refuse(key);
		}
		filled = filled.replaceAll(`{{${key}}}`, () => value);
	}
	return filled;
}

/**
 * The launch line of a game with `launchArgs`, one item per argument, with
 * the variables filled in (`{{PORT_<name>}}` and the memory templates are
 * expanded later, like in every env value).
 *
 * An argument with a variable that is empty is left out. When that argument
 * is only the placeholder and the argument right before it is a flag name
 * (`+sv_password`, `{{PASSWORD}}`), the flag is left out with it.
 */
export function composeLaunchLine(
	launchArgs: readonly string[],
	values: ReadonlyMap<string, string>,
	guard: LaunchValueGuard
): string[] {
	const line: string[] = [];
	// Index in `launchArgs` of the flag name that is the last item of `line`.
	let flagIndex = -1;
	for (const [index, arg] of launchArgs.entries()) {
		const keys = launchPlaceholders(arg).filter((name) => values.has(name));
		if (keys.length === 0) {
			line.push(arg);
			flagIndex = isLaunchFlagWord(arg) ? index : -1;
			continue;
		}
		const filled = filledLaunchArg(arg, keys, values, guard);
		if (filled === null) {
			if (isBarePlaceholder(arg) && flagIndex === index - 1) {
				line.pop();
			}
		} else {
			line.push(filled);
		}
		flagIndex = -1;
	}
	return line;
}
