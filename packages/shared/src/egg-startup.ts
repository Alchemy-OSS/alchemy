/**
 * The start line of a Pterodactyl egg, split into the arguments of a
 * template launch line (`runtime.launch`). Only plain words, quotes around
 * plain words and `{{VAR}}` / `${VAR}` placeholders are understood. Shell
 * syntax is never rewritten: a line with any makes the split fail, and a
 * person writes the launch line by hand.
 */

/** Same characters a template launch argument may have around placeholders. */
const FIXED_CHARACTER = /^[A-Za-z0-9_.:@,=/%^+-]$/;
const PLACEHOLDER_NAME = /^[A-Za-z_][A-Za-z0-9_]*/;

/** Egg placeholders the panel fills in itself, and what they become. */
const PANEL_PLACEHOLDERS: Readonly<Record<string, string>> = {
	SERVER_IP: "0.0.0.0",
	SERVER_MEMORY: "{{MEMORY_MB}}",
	SERVER_PORT: "{{PORT_game}}",
};

export type StartupSplit =
	| { args: string[]; ok: true }
	| { ok: false; reason: string };

/** A `{{NAME}}` or `${NAME}` placeholder at `index`, or null. */
function placeholderAt(
	text: string,
	index: number
): { length: number; name: string } | null {
	const [open, close] = text.startsWith("{{", index)
		? ["{{", "}}"]
		: ["${", "}"];
	if (!text.startsWith(open, index)) {
		return null;
	}
	const name = PLACEHOLDER_NAME.exec(text.slice(index + open.length))?.[0];
	if (!(name && text.startsWith(close, index + open.length + name.length))) {
		return null;
	}
	return { length: open.length + name.length + close.length, name };
}

/** The state of {@link splitStartup} while it walks the line. */
interface SplitState {
	args: string[];
	current: string | null;
	quote: string | null;
}

/** Ends the argument that is being read, if there is one. */
function endArgument(state: SplitState) {
	if (state.current !== null) {
		state.args.push(state.current);
		state.current = null;
	}
}

/** Opens or closes a quote. Returns a reason when the quotes are nested. */
function toggleQuote(state: SplitState, character: string): string | null {
	if (state.quote === null) {
		state.quote = character;
		state.current ??= "";
		return null;
	}
	if (state.quote === character) {
		state.quote = null;
		return null;
	}
	return "a quote inside another quote";
}

/** Why `character` cannot be part of an argument, or null. */
function characterProblem(character: string): string | null {
	if (FIXED_CHARACTER.test(character)) {
		return null;
	}
	const shown = character === " " ? "a space inside quotes" : character;
	return `the start line has shell syntax or a character that cannot be mapped (${shown})`;
}

/**
 * Split an egg start line into arguments. Any shell syntax (`;`, `&`, `|`,
 * `$(...)`, a redirect, a glob, a space inside quotes) makes the line
 * unmappable: it is not rewritten.
 */
export function splitStartup(startup: string): StartupSplit {
	const state: SplitState = { args: [], current: null, quote: null };
	let index = 0;
	while (index < startup.length) {
		const character = startup[index] ?? "";
		const placeholder = placeholderAt(startup, index);
		let problem: string | null = null;
		if (state.quote === null && (character === " " || character === "\t")) {
			endArgument(state);
		} else if (character === '"' || character === "'") {
			problem = toggleQuote(state, character);
		} else if (placeholder) {
			const mapped = PANEL_PLACEHOLDERS[placeholder.name];
			state.current = `${state.current ?? ""}${mapped ?? `{{${placeholder.name}}}`}`;
			index += placeholder.length - 1;
		} else {
			problem = characterProblem(character);
			state.current = `${state.current ?? ""}${character}`;
		}
		if (problem !== null) {
			return { ok: false, reason: problem };
		}
		index += 1;
	}
	if (state.quote !== null) {
		return { ok: false, reason: "a quote that is not closed" };
	}
	endArgument(state);
	if (state.args.some((arg) => arg === "")) {
		return { ok: false, reason: "an empty quoted argument" };
	}
	return { args: state.args, ok: true };
}
