import type { GameVariable } from "@alchemy/shared/games";
import { variableValueIssue } from "@alchemy/shared/games-env";

import { matchesTokens, searchTokens } from "./settings-sections";

/**
 * Startup variables table (Settings and the Mods tab): what each row shows,
 * what differs from the game's default, what is unsaved and what is wrong
 * with a value before it is sent.
 */

/** Value the API uses for secrets that are set but not revealed. */
export const SECRET_MASK = "••••••";

/** The API rejects longer values (`MAX_VARIABLE_LENGTH` of the control plane). */
export const VARIABLE_MAX_CHARS = 1024;

const NUMERIC = /^-?\d+(\.\d+)?$/;
const LINE_BREAK = /[\r\n]/;

/** Form values of the variables: the saved override, else the default. */
export function initialVariableValues(
	variables: readonly GameVariable[],
	overrides: Readonly<Record<string, string>>
): Record<string, string> {
	return Object.fromEntries(
		variables.map((variable) => [
			variable.key,
			overrides[variable.key] ?? variable.default,
		])
	);
}

/** What is wrong with a value, in words for under the field; null when fine. */
export function variableError(
	variable: GameVariable,
	value: string
): string | null {
	if (variable.type === "secret" && value === SECRET_MASK) {
		return null;
	}
	if (value.length > VARIABLE_MAX_CHARS) {
		return `Use at most ${VARIABLE_MAX_CHARS} characters`;
	}
	if (LINE_BREAK.test(value)) {
		return "Use a single line";
	}
	if (variable.type === "number" && value !== "" && !NUMERIC.test(value)) {
		return "Enter a number, like 20";
	}
	if (
		variable.type === "enum" &&
		variable.options &&
		!variable.options.includes(value)
	) {
		return "Pick one of the options";
	}
	// A start command and a required value (bring your own game) get the
	// API's own rules, so a refusal shows before Save.
	if (variable.launchLine || variable.required) {
		return variableValueIssue(variable, value);
	}
	return null;
}

/**
 * Whether a value differs from the game's default. Saved secrets are masked,
 * so there is nothing to compare: they never count as changed.
 */
export function differsFromDefault(
	variable: GameVariable,
	value: string
): boolean {
	if (variable.type === "secret") {
		return false;
	}
	return value !== variable.default;
}

/** Whether "Reset to default" is offered for a row (never to an empty required value). */
export function canResetToDefault(
	variable: GameVariable,
	value: string,
	locked = false
): boolean {
	return (
		!(locked || variable.required) &&
		variable.userEditable &&
		differsFromDefault(variable, value)
	);
}

/** The default as shown next to a changed value ("on", "empty", "20"). */
export function defaultLabel(variable: GameVariable): string {
	if (variable.type === "boolean") {
		return variable.default === "true" ? "on" : "off";
	}
	return variable.default === "" ? "empty" : variable.default;
}

/** Unsaved edits: the editable variables whose value differs from the saved one. */
export function changedVariables(
	variables: readonly GameVariable[],
	baseline: Readonly<Record<string, string>>,
	values: Readonly<Record<string, string>>,
	locked = false
): Record<string, string> {
	const diff: Record<string, string> = {};
	if (locked) {
		return diff;
	}
	for (const variable of variables) {
		const next = values[variable.key] ?? "";
		if (variable.userEditable && next !== (baseline[variable.key] ?? "")) {
			diff[variable.key] = next;
		}
	}
	return diff;
}

/** Error per variable key; only keys with a problem are present. */
export function variableErrors(
	variables: readonly GameVariable[],
	values: Readonly<Record<string, string>>
): Record<string, string> {
	const errors: Record<string, string> = {};
	for (const variable of variables) {
		const error = variableError(variable, values[variable.key] ?? "");
		if (error) {
			errors[variable.key] = error;
		}
	}
	return errors;
}

/** How many variables differ from the game's default right now. */
export function countDifferingFromDefault(
	variables: readonly GameVariable[],
	values: Readonly<Record<string, string>>
): number {
	return variables.filter((variable) =>
		differsFromDefault(variable, values[variable.key] ?? "")
	).length;
}

/** Text the "Find a setting" box matches for one variable. */
export function variableSearchText(variable: GameVariable): string {
	return [variable.label, variable.key, variable.description ?? ""].join(" ");
}

/**
 * Rows the table shows for a search and the "changed only" switch. A search
 * that names no row at all keeps every row, so the card is never empty just
 * because its title matched.
 */
export function visibleVariables(
	variables: readonly GameVariable[],
	options: {
		onlyChanged?: boolean;
		query?: string;
		values?: Readonly<Record<string, string>>;
	} = {}
): GameVariable[] {
	const tokens = searchTokens(options.query ?? "");
	let rows = [...variables];
	if (tokens.length > 0) {
		const hits = rows.filter((variable) =>
			matchesTokens(variableSearchText(variable), tokens)
		);
		rows = hits.length > 0 ? hits : rows;
	}
	if (options.onlyChanged) {
		const values = options.values ?? {};
		const changed = rows.filter((variable) =>
			differsFromDefault(variable, values[variable.key] ?? "")
		);
		rows = changed.length > 0 ? changed : rows;
	}
	return rows;
}

/** What happens to the server when startup variables are saved. */
export type VariablesApply = "restarts" | "next-start";

/** A running server restarts with the new values; a stopped one uses them next time. */
export function variablesApply(powerState: string | undefined): VariablesApply {
	return powerState === "running" || powerState === "starting"
		? "restarts"
		: "next-start";
}
