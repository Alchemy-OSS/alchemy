import type { GameId } from "@alchemy/shared/games";

import type { ConsoleArg, ConsoleCommandSpec } from "./console-command-spec";
import {
	MINECRAFT_BEDROCK,
	MINECRAFT_JAVA,
} from "./console-commands-minecraft";
import { CS2, TF2 } from "./console-commands-source";

/**
 * Console autocomplete: the commands each game understands (the lists live in
 * console-commands-minecraft and console-commands-source) and the engine that
 * turns what is typed into suggestions.
 */

/**
 * The commands console autocomplete knows for a game, each with a one-line
 * hint. A game adds its commands by returning a list from here.
 */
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
