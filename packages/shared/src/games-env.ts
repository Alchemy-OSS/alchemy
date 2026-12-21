import { composeLaunchLine } from "./game-template-launch";
import { LAUNCH_ARGS_ENV, LAUNCH_ARGS_SEPARATOR } from "./game-template-runner";
import {
	type GameDefinition,
	type GameVariable,
	isLaunchArgValue,
	LAUNCH_ARG_VALUE_MESSAGE,
} from "./games";
import { splitStartCommand, startCommandIssue } from "./start-command";

/**
 * The values of a game's startup variables and the env of its container:
 * the value rules the API and the deploy wizard share, and
 * {@link resolveGameEnv}, which turns the stored values into the env the
 * agent passes to the container (for a game of the steam runner, the launch
 * line in `LAUNCH_ARGS_ENV`).
 */

/** Shown for an empty value of a `required` variable. */
export const REQUIRED_VALUE_MESSAGE = "Required";

/** Longest startup variable value the API accepts. */
export const VARIABLE_VALUE_MAX_CHARS = 1024;
const VARIABLE_MULTILINE = /[\r\n\0]/;
const NUMBER_VALUE = /^-?\d+(\.\d+)?$/;
const INTEGER_VALUE = /^-?\d+$/;

function numberValueIssue(
	variable: GameVariable,
	value: string
): string | null {
	if (!NUMBER_VALUE.test(value)) {
		return "Must be a number";
	}
	if (variable.integer && !INTEGER_VALUE.test(value)) {
		return "Must be a whole number";
	}
	const parsed = Number(value);
	if (variable.min !== undefined && parsed < variable.min) {
		return `Must be at least ${variable.min}`;
	}
	if (variable.max !== undefined && parsed > variable.max) {
		return `Must be at most ${variable.max}`;
	}
	return null;
}

function typedValueIssue(variable: GameVariable, value: string): string | null {
	switch (variable.type) {
		case "number":
			return numberValueIssue(variable, value);
		case "boolean":
			return value === "true" || value === "false"
				? null
				: 'Must be "true" or "false"';
		case "enum":
			return !variable.options || variable.options.includes(value)
				? null
				: `Must be one of: ${variable.options.join(", ")}`;
		default:
			return null;
	}
}

/**
 * Why `value` is not acceptable for `variable`, or null when it is. The one
 * place the value rules of the catalog live: single line, length, type
 * (number, boolean, enum), `integer` / `min` / `max`, `minLength`,
 * `pattern` and, for a `launchArg` or `launchValue` variable,
 * `LAUNCH_ARG_VALUE_PATTERN` of `./games`, and for a `launchLine` variable
 * the start command rules of `./start-command`.
 * An empty value is fine (it resets the variable to its default) unless
 * the variable is `required`.
 * The API (`validateVariables` in `@alchemy/db/variables`) and the deploy
 * wizard both call it; masked secrets, read-only variables and weak
 * generated secrets are the caller's business.
 */
export function variableValueIssue(
	variable: GameVariable,
	value: string
): string | null {
	if (value.length > VARIABLE_VALUE_MAX_CHARS) {
		return `Must be at most ${VARIABLE_VALUE_MAX_CHARS} characters`;
	}
	if (VARIABLE_MULTILINE.test(value)) {
		return "Must be a single line";
	}
	if (value === "") {
		return variable.required ? REQUIRED_VALUE_MESSAGE : null;
	}
	if (variable.launchLine) {
		return startCommandIssue(value);
	}
	const typed = typedValueIssue(variable, value);
	if (typed) {
		return typed;
	}
	if (variable.minLength !== undefined && value.length < variable.minLength) {
		return `Must be at least ${variable.minLength} characters`;
	}
	if (
		variable.pattern !== undefined &&
		!new RegExp(variable.pattern, "u").test(value)
	) {
		return variable.patternMessage ?? "Has characters that are not allowed";
	}
	if (
		(variable.launchArg || variable.launchValue) &&
		!isLaunchArgValue(value)
	) {
		return LAUNCH_ARG_VALUE_MESSAGE;
	}
	return null;
}

/**
 * Thrown by {@link resolveGameEnv} when a value that would go into a
 * composed launch argument string or a launch line does not fit
 * `LAUNCH_ARG_VALUE_PATTERN` of `./games`. The message never contains the value
 * (it may be a password).
 */
export class LaunchArgumentError extends Error {
	readonly gameId: string;
	readonly key: string;
	constructor(gameId: string, key: string) {
		super(
			`Refusing to start ${gameId}: ${key} cannot be used as a launch argument. ${LAUNCH_ARG_VALUE_MESSAGE}`
		);
		this.name = "LaunchArgumentError";
		this.gameId = gameId;
		this.key = key;
	}
}

const PORT_TEMPLATE = /\{\{PORT_(\w+)\}\}/g;

/** Share of the game memory a `{{HEAP_MB}}` template stands for. */
export const HEAP_MEMORY_RATIO = 0.75;

/** `{{HEAP_MB}}`: 75 percent of the game memory, rounded down to a whole MB. */
export function heapMemoryMb(memoryMb: number): number {
	return Math.floor(memoryMb * HEAP_MEMORY_RATIO);
}

/** Share of the game memory kept off the Java heap (#118). */
export const JAVA_OFF_HEAP_RATIO = 0.15;
const JAVA_OFF_HEAP_MIN_MB = 512;
const JAVA_OFF_HEAP_MAX_MB = 2048;

/**
 * `{{JAVA_HEAP_MB}}` (#118): the Java heap (`-Xms` = `-Xmx`) for a game
 * memory. The container's limit is the game memory, so the JVM's own memory
 * (metaspace, threads, GC, direct buffers) needs room outside the heap:
 * 15 percent of it, at least 512 MB and at most 2 GB.
 */
export function javaHeapMemoryMb(memoryMb: number): number {
	const reserve = Math.min(
		JAVA_OFF_HEAP_MAX_MB,
		Math.max(JAVA_OFF_HEAP_MIN_MB, Math.round(memoryMb * JAVA_OFF_HEAP_RATIO))
	);
	return Math.max(JAVA_OFF_HEAP_MIN_MB, memoryMb - reserve);
}

/** What the image gets for a stored value (see `envValues`). */
function envValueOf(variable: GameVariable, value: string): string {
	const mapped = variable.envValues;
	return mapped && Object.hasOwn(mapped, value) ? (mapped[value] ?? "") : value;
}

export interface ResolveGameEnvContext {
	eulaAccepted?: boolean;
	/**
	 * Called for a `generate` variable that resolves empty (no override, or
	 * an empty one): the control plane returns its per-server fallback
	 * secret. Needed before the env is built, because a `launchArg` variable
	 * has no env of its own to patch afterwards.
	 */
	fillGenerated?: (variable: GameVariable) => string | undefined;
	memoryMb: number;
}

/**
 * Resolve the container env for a game: static env + variable defaults +
 * user overrides (empty values are left out unless the variable is
 * `forceEmpty`), with `{{MEMORY_MB}}`, `{{HEAP_MB}}` and `{{PORT_<name>}}`
 * templates expanded.
 *
 * A variable with `envValues` is translated first. A variable with
 * `launchArg` is not an env of its own: `<flag> <value>` is appended to the
 * env it names; a value that does not fit `LAUNCH_ARG_VALUE_PATTERN`
 * throws a {@link LaunchArgumentError}.
 *
 * v5 B7: for a game with an `eula`, `eula.envKey=eula.envValue` is added
 * only when `ctx.eulaAccepted` is true (see `eulaEnvAllowed`, `./game-eula`).
 * Omitting `eulaAccepted` keeps the pre-v5 behaviour (accepted) for
 * callers that predate the field.
 */
export function resolveGameEnv(
	game: GameDefinition,
	overrides: Record<string, string>,
	ctx: ResolveGameEnvContext
): Record<string, string> {
	const env: Record<string, string> = { ...game.env };
	if (game.eula && (ctx.eulaAccepted ?? true)) {
		env[game.eula.envKey] = game.eula.envValue;
	}
	const launchArgs = new Map<string, string[]>();
	// A game with `launchArgs` has no variable env: every value goes into
	// the launch line, built below.
	const envVariables = game.launchArgs ? [] : game.variables;
	for (const variable of envVariables) {
		// Control-plane settings (the Java runtime) never reach the container.
		if (variable.group === "runtime") {
			continue;
		}
		const value = resolvedVariableValue(variable, overrides, ctx);
		if (variable.launchArg) {
			addLaunchArg(launchArgs, game, variable, value);
			continue;
		}
		if (variable.launchLine) {
			env[variable.key] = startCommandEnv(game, variable, value);
			continue;
		}
		const mapped = envValueOf(variable, value);
		if (mapped !== "" || variable.forceEmpty) {
			env[variable.key] = mapped;
		}
	}
	for (const [key, parts] of launchArgs) {
		env[key] = [env[key] ?? "", ...parts]
			.filter((part) => part !== "")
			.join(" ");
	}
	if (game.launchArgs) {
		env[LAUNCH_ARGS_ENV] = launchLineEnv(game, game.launchArgs, overrides, ctx);
	}
	return Object.fromEntries(
		Object.entries(env).map(([k, v]) => [
			k,
			expandEnvTemplates(game, ctx.memoryMb, v),
		])
	);
}

/**
 * The env value of a start command (`launchLine`): its arguments, one per
 * line. A command the rules refuse throws a {@link LaunchArgumentError}
 * (it was checked when it was set; this keeps a bad stored value from
 * ever reaching the runner).
 */
function startCommandEnv(
	game: GameDefinition,
	variable: GameVariable,
	value: string
): string {
	if (value === "") {
		return "";
	}
	const split = splitStartCommand(value);
	if (!split.ok) {
		throw new LaunchArgumentError(game.id, variable.key);
	}
	return split.args.join(LAUNCH_ARGS_SEPARATOR);
}

/**
 * Queue `<flag> <value>` of a variable with `launchArg` for the env it
 * names; an empty value adds nothing.
 */
function addLaunchArg(
	launchArgs: Map<string, string[]>,
	game: GameDefinition,
	variable: GameVariable,
	value: string
): void {
	if (!variable.launchArg || value === "") {
		return;
	}
	if (!isLaunchArgValue(value)) {
		throw new LaunchArgumentError(game.id, variable.key);
	}
	const parts = launchArgs.get(variable.launchArg.env) ?? [];
	parts.push(`${variable.launchArg.flag} ${value}`);
	launchArgs.set(variable.launchArg.env, parts);
}

/**
 * The value of `LAUNCH_ARGS_ENV` for a game with `launchArgs`: the launch
 * line with the variables filled in, one argument per line. A value that
 * does not fit `LAUNCH_ARG_VALUE_PATTERN` throws a
 * {@link LaunchArgumentError}: it could otherwise hold a line break, which
 * ends an argument.
 */
function launchLineEnv(
	game: GameDefinition,
	launchArgs: readonly string[],
	overrides: Record<string, string>,
	ctx: ResolveGameEnvContext
): string {
	const values = new Map(
		game.variables.map((variable) => [
			variable.key,
			envValueOf(variable, resolvedVariableValue(variable, overrides, ctx)),
		])
	);
	return composeLaunchLine(launchArgs, values, {
		isValue: isLaunchArgValue,
		refuse: (key: string): never => {
			throw new LaunchArgumentError(game.id, key);
		},
	}).join(LAUNCH_ARGS_SEPARATOR);
}

/** Override or default of a variable, with the generated fallback when empty. */
function resolvedVariableValue(
	variable: GameVariable,
	overrides: Record<string, string>,
	ctx: ResolveGameEnvContext
): string {
	const value = overrides[variable.key] ?? variable.default;
	if (value === "" && variable.generate && ctx.fillGenerated) {
		return ctx.fillGenerated(variable) ?? "";
	}
	return value;
}

/**
 * `{{MEMORY_MB}}`, `{{HEAP_MB}}`, `{{JAVA_HEAP_MB}}` and `{{PORT_<name>}}`
 * in an env value.
 */
function expandEnvTemplates(
	game: GameDefinition,
	memoryMb: number,
	value: string
): string {
	return value
		.replaceAll("{{MEMORY_MB}}", String(memoryMb))
		.replaceAll("{{JAVA_HEAP_MB}}", String(javaHeapMemoryMb(memoryMb)))
		.replaceAll("{{HEAP_MB}}", String(heapMemoryMb(memoryMb)))
		.replace(PORT_TEMPLATE, (_, name: string) =>
			String(game.ports.find((p) => p.name === name)?.port ?? "")
		);
}

/**
 * Variables marked `requiredForPublicPlay` that resolve empty with these
 * overrides (B10): the UI warns that internet players cannot join.
 */
export function missingPublicPlayVariables(
	game: GameDefinition,
	overrides: Record<string, string>
): GameVariable[] {
	return game.variables.filter(
		(variable) =>
			variable.requiredForPublicPlay === true &&
			(overrides[variable.key] ?? variable.default).trim() === ""
	);
}
