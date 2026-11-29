import type {
	ConfigChoice,
	ConfigChoiceField,
	ConfigDialect,
	ConfigField,
	ConfigFormSchema,
} from "./types";

/**
 * Reading, writing and checking single values of a config form.
 */

const INTEGER = /^[+-]?\d+$/;
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)$/;
const TRUE_WORDS = new Set(["true", "1", "yes", "on"]);
const FALSE_WORDS = new Set(["false", "0", "no", "off"]);
const SECRET_KEY = /pass(word)?|secret|token|authkey|(^|[_.-])pw$/i;
const LINE_BREAK = /[\r\n]/;

/** Whether an unknown key looks like it holds a password or token. */
export function isSecretKey(key: string): boolean {
	return SECRET_KEY.test(key);
}

/** On or off for a toggle value, or null when it is not a known on/off word. */
export function toggleState(raw: string): boolean | null {
	const value = raw.trim().toLowerCase();
	if (TRUE_WORDS.has(value)) {
		return true;
	}
	if (FALSE_WORDS.has(value)) {
		return false;
	}
	if (DECIMAL.test(value)) {
		return Number(value) !== 0;
	}
	return null;
}

/**
 * Text to write for a toggle, in the style the file already uses
 * (`1`/`0` or `true`/`false`), else the schema's words.
 */
export function toggleValue(
	on: boolean,
	current: string | undefined,
	schema: Pick<ConfigFormSchema, "toggleWords">
): string {
	const value = current?.trim().toLowerCase();
	if (value !== undefined && DECIMAL.test(value)) {
		return on ? "1" : "0";
	}
	if (value === "true" || value === "false") {
		return on ? "true" : "false";
	}
	return on ? schema.toggleWords.on : schema.toggleWords.off;
}

/** The choice a raw value stands for (value or alias, any case). */
export function matchChoice(
	field: ConfigChoiceField,
	raw: string
): ConfigChoice | undefined {
	const value = raw.trim().toLowerCase();
	return field.options.find(
		(option) =>
			option.value.toLowerCase() === value ||
			(option.aliases ?? []).some((alias) => alias.toLowerCase() === value)
	);
}

/** Whether two raw values mean the same thing for this field. */
export function sameValue(field: ConfigField, a: string, b: string): boolean {
	if (a === b) {
		return true;
	}
	switch (field.type) {
		case "toggle": {
			const left = toggleState(a);
			return left !== null && left === toggleState(b);
		}
		case "choice": {
			const left = matchChoice(field, a);
			return left !== undefined && left === matchChoice(field, b);
		}
		case "number":
			return (
				DECIMAL.test(a.trim()) &&
				DECIMAL.test(b.trim()) &&
				Number(a) === Number(b)
			);
		default:
			return false;
	}
}

function dialectProblem(dialect: ConfigDialect, value: string): string | null {
	if (dialect !== "java-properties" && LINE_BREAK.test(value)) {
		return "Keep this on one line.";
	}
	if (dialect === "source-cfg" && value.includes('"')) {
		return "Double quotes can't be used here.";
	}
	return null;
}

function numberProblem(
	field: Extract<ConfigField, { type: "number" }>,
	raw: string
): string | null {
	const value = raw.trim();
	const integer = field.integer ?? true;
	if (!(integer ? INTEGER : DECIMAL).test(value)) {
		return integer ? "Enter a whole number." : "Enter a number.";
	}
	const number = Number(value);
	if (field.min !== undefined && number < field.min) {
		return field.max === undefined
			? `Use ${field.min} or more.`
			: `Use a number from ${field.min} to ${field.max}.`;
	}
	if (field.max !== undefined && number > field.max) {
		return field.min === undefined
			? `Use ${field.max} or less.`
			: `Use a number from ${field.min} to ${field.max}.`;
	}
	return null;
}

/**
 * Problem with a value, in plain words, or null when it can be saved.
 * Pass `null` as field for a key the schema does not know.
 */
export function validateConfigValue(
	dialect: ConfigDialect,
	field: ConfigField | null,
	value: string
): string | null {
	const general = dialectProblem(dialect, value);
	if (general || !field) {
		return general;
	}
	switch (field.type) {
		case "number":
			return numberProblem(field, value);
		case "choice":
			return matchChoice(field, value) ? null : "Pick one of the options.";
		case "toggle":
			return toggleState(value) === null ? "Turn this on or off." : null;
		default:
			return null;
	}
}
