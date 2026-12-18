import { isLaunchArgValue } from "./games";

/**
 * The variables of a Pterodactyl egg, mapped to the variables of a draft
 * game template. Laravel style rules (`required|integer|between:1,64`)
 * become `type`, `min`, `max`, `options` and `pattern`. A rule this file
 * does not know is named in the notes, never approximated.
 */

/** The fields of an egg variable the importer reads. */
export interface EggVariable {
	default_value: string;
	env_variable: string;
	name: string;
	rules?: string | null;
	user_editable?: boolean | number | null;
}

/** Egg variables that only steer the install script or the panel's image. */
export const INSTALLER_VARIABLES: readonly string[] = [
	"AUTO_UPDATE",
	"INSTALL_FLAGS",
	"SRCDS_APPID",
	"SRCDS_BETAID",
	"SRCDS_BETAPASS",
	"STEAM_AUTH",
	"STEAM_PASS",
	"STEAM_USER",
	"WINDOWS_INSTALL",
];

const SECRET_NAME = /PASS|TOKEN|SECRET|KEY|RCON/i;
const NUMBER = /^-?\d+(?:\.\d+)?$/;
// `[\s\S]` instead of the `s` flag: the web app compiles for ES2017.
const REGEX_RULE = /^regex:\/([\s\S]*)\/([a-z]*)$/;

export interface DraftVariable {
	default: string;
	integer?: boolean;
	key: string;
	label: string;
	max?: number;
	min?: number;
	options?: string[];
	pattern?: string;
	patternMessage?: string;
	type: "boolean" | "enum" | "number" | "secret" | "string";
	userEditable?: boolean;
}

export interface ParsedRules {
	alphabet: string | null;
	between: [number, number] | null;
	boolean: boolean;
	integer: boolean;
	max: number | null;
	min: number | null;
	numeric: boolean;
	options: string[] | null;
	regex: string | null;
	size: number | null;
	unmapped: string[];
}

function numberOf(text: string | undefined): number | null {
	return text !== undefined && NUMBER.test(text) ? Number(text) : null;
}

/** A Laravel `regex:` rule runs to the end of the rule string. */
function splitRules(rules: string): string[] {
	const at = rules.indexOf("regex:");
	const plain = at === -1 ? rules : rules.slice(0, at);
	const parts = plain.split("|").filter((part) => part.trim() !== "");
	return at === -1 ? parts : [...parts, rules.slice(at)];
}

/** Rules with an argument (`max:20`). Returns false for a rule it does not know. */
function applyValueRule(parsed: ParsedRules, name: string, value: string) {
	const [first, second] = value.split(",");
	switch (name) {
		case "max":
			parsed.max = numberOf(first);
			return parsed.max !== null;
		case "min":
			parsed.min = numberOf(first);
			return parsed.min !== null;
		case "size":
			parsed.size = numberOf(first);
			return parsed.size !== null;
		case "between": {
			const low = numberOf(first);
			const high = numberOf(second);
			parsed.between = low !== null && high !== null ? [low, high] : null;
			return parsed.between !== null;
		}
		case "in":
			parsed.options = value.split(",");
			return true;
		default:
			return false;
	}
}

/** Rules without an argument. Returns false for a rule it does not know. */
function applyFlagRule(parsed: ParsedRules, rule: string): boolean {
	switch (rule) {
		case "required":
		case "nullable":
		case "string":
			return true;
		case "boolean":
			parsed.boolean = true;
			return true;
		case "integer":
			parsed.integer = true;
			parsed.numeric = true;
			return true;
		case "numeric":
			parsed.numeric = true;
			return true;
		case "alpha_num":
			parsed.alphabet = "A-Za-z0-9";
			return true;
		case "alpha_dash":
			parsed.alphabet = "A-Za-z0-9_-";
			return true;
		default:
			return false;
	}
}

/** Laravel style rule string (`required|string|max:20`) into what we can map. */
export function parseEggRules(rules: string): ParsedRules {
	const parsed: ParsedRules = {
		alphabet: null,
		between: null,
		boolean: false,
		integer: false,
		max: null,
		min: null,
		numeric: false,
		options: null,
		regex: null,
		size: null,
		unmapped: [],
	};
	for (const rule of splitRules(rules)) {
		const trimmed = rule.trim();
		const regex = REGEX_RULE.exec(trimmed);
		if (regex) {
			// A regex with flags cannot be written as a plain pattern.
			if (regex[2] === "") {
				parsed.regex = regex[1] ?? null;
			} else {
				parsed.unmapped.push(trimmed);
			}
			continue;
		}
		const colon = trimmed.indexOf(":");
		const known =
			colon === -1
				? applyFlagRule(parsed, trimmed)
				: applyValueRule(
						parsed,
						trimmed.slice(0, colon),
						trimmed.slice(colon + 1)
					);
		if (!known) {
			parsed.unmapped.push(trimmed);
		}
	}
	return parsed;
}

/** `pattern` for a text value: a regex rule, or an alphabet and a length. */
function textPattern(rules: ParsedRules): {
	pattern?: string;
	patternMessage?: string;
} {
	if (rules.regex !== null) {
		return { pattern: rules.regex };
	}
	const low = rules.size ?? rules.between?.[0] ?? rules.min ?? 0;
	const high = rules.size ?? rules.between?.[1] ?? rules.max;
	if (rules.alphabet === null && high === null && low === 0) {
		return {};
	}
	const length = `{${low},${high ?? ""}}`;
	const set = rules.alphabet === null ? "." : `[${rules.alphabet}]`;
	const what = rules.alphabet === null ? "characters" : "letters or digits";
	const size = high === null ? `at least ${low}` : `${low} to ${high}`;
	return {
		pattern: `^${set}${length}$`,
		patternMessage: `Use ${size} ${what}`,
	};
}

/** A draft variable of the egg's rules, without the notes on its values. */
function mappedVariable(
	variable: EggVariable,
	rules: ParsedRules,
	notes: string[]
): DraftVariable {
	const key = variable.env_variable;
	const base = {
		default: variable.default_value,
		key,
		label: variable.name,
		...(variable.user_editable ? {} : { userEditable: false }),
	};
	if (rules.options) {
		return { ...base, options: rules.options, type: "enum" };
	}
	if (rules.boolean) {
		// Eggs write booleans as 0 and 1; the value goes into the launch line as it is.
		notes.push(
			`${key}: boolean rule, imported as a choice of the egg's values`
		);
		const yesNo = ["true", "false"].includes(variable.default_value);
		return {
			...base,
			options: yesNo ? ["true", "false"] : ["0", "1"],
			type: "enum",
		};
	}
	if (rules.numeric) {
		const min = rules.between?.[0] ?? rules.min;
		const max = rules.between?.[1] ?? rules.max;
		return {
			...base,
			...(rules.integer ? { integer: true } : {}),
			...(max === null || max === undefined ? {} : { max }),
			...(min === null || min === undefined ? {} : { min }),
			type: "number",
		};
	}
	const secret = SECRET_NAME.test(key);
	if (secret) {
		notes.push(`${key}: looks like a secret by its name, imported as a secret`);
	}
	return { ...base, ...textPattern(rules), type: secret ? "secret" : "string" };
}

/**
 * Notes for a default or option that cannot go into a launch argument (not
 * one plain word, see `isLaunchArgValue`). The template check would refuse
 * it, so a person picks another value. The value itself is not repeated:
 * it may be a password.
 */
function launchValueNotes(draft: DraftVariable): string[] {
	const notes: string[] = [];
	if (draft.default !== "" && !isLaunchArgValue(draft.default)) {
		notes.push(
			`${draft.key}: the default is not one plain word and cannot go into a launch argument. Choose another default`
		);
	}
	const badOptions = (draft.options ?? []).filter(
		(option) => option !== "" && !isLaunchArgValue(option)
	);
	if (badOptions.length > 0) {
		notes.push(
			`${draft.key}: ${badOptions.length} of its choices are not one plain word and cannot go into a launch argument. Change or remove them`
		);
	}
	return notes;
}

/** The draft variable of an egg variable, with what a person must check. */
export function draftVariable(
	variable: EggVariable,
	notes: string[]
): DraftVariable {
	const rules = parseEggRules(variable.rules ?? "");
	for (const rule of rules.unmapped) {
		notes.push(`${variable.env_variable}: the rule "${rule}" was not mapped`);
	}
	const draft = mappedVariable(variable, rules, notes);
	notes.push(...launchValueNotes(draft));
	return draft;
}
