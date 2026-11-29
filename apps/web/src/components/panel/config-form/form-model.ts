import {
	applyConfigChanges,
	configValues,
	parseConfig,
} from "@alchemy/shared/config-forms/parse";
import {
	CONFIG_GROUPS,
	type ConfigField,
	type ConfigFormSchema,
	type ConfigGroup,
} from "@alchemy/shared/config-forms/types";
import {
	isSecretKey,
	sameValue,
	toggleState,
	toggleValue,
	validateConfigValue,
} from "@alchemy/shared/config-forms/values";

/**
 * State of the config form, kept apart from React so it can be tested:
 * `draft` is the file text (with any edits made in the text view) and
 * `edits` are the form changes on top of it.
 */

const WHITESPACE = /\s+/;

export const OTHER_GROUP = "Other settings";
export type FormGroup = ConfigGroup | typeof OTHER_GROUP;
export const FORM_GROUPS: FormGroup[] = [...CONFIG_GROUPS, OTHER_GROUP];

export interface FormRow {
	/** Unsaved change compared with the file on the server. */
	changed: boolean;
	/** Shown value. */
	current: string;
	error: string | null;
	/** Null for a key the schema does not know. */
	field: ConfigField | null;
	group: FormGroup;
	/** The value equals the game's default (always true for unknown keys). */
	isDefault: boolean;
	key: string;
	label: string;
	secret: boolean;
}

export type FormEdits = Readonly<Record<string, string>>;

/** The text that Save would write. */
export function workingText(
	schema: ConfigFormSchema,
	draft: string,
	edits: FormEdits
): string {
	return Object.keys(edits).length === 0
		? draft
		: applyConfigChanges(draft, schema.dialect, edits);
}

function valuesOf(schema: ConfigFormSchema, text: string): Map<string, string> {
	return configValues(parseConfig(text, schema.dialect));
}

/** Every row of the form, in group order, unknown keys last in file order. */
export function buildRows(
	schema: ConfigFormSchema,
	saved: string,
	draft: string,
	edits: FormEdits
): FormRow[] {
	const savedValues = valuesOf(schema, saved);
	const working = valuesOf(schema, workingText(schema, draft, edits));
	const known = new Set(schema.fields.map((field) => field.key));
	const rows: FormRow[] = [];
	for (const field of schema.fields) {
		const inFile = working.get(field.key);
		if (field.legacy && inFile === undefined) {
			continue;
		}
		const current = inFile ?? field.default;
		const changed = inFile !== savedValues.get(field.key);
		rows.push({
			changed,
			current,
			error: changed
				? validateConfigValue(schema.dialect, field, current)
				: null,
			field,
			group: field.group,
			isDefault: sameValue(field, current, field.default),
			key: field.key,
			label: field.label,
			secret: field.secret === true,
		});
	}
	for (const [key, current] of working) {
		if (known.has(key)) {
			continue;
		}
		const changed = current !== savedValues.get(key);
		rows.push({
			changed,
			current,
			error: changed
				? validateConfigValue(schema.dialect, null, current)
				: null,
			field: null,
			group: OTHER_GROUP,
			isDefault: true,
			key,
			label: key,
			secret: isSecretKey(key),
		});
	}
	const order = (row: FormRow) => FORM_GROUPS.indexOf(row.group);
	return rows
		.map((row, index) => ({ index, row }))
		.sort((a, b) => order(a.row) - order(b.row) || a.index - b.index)
		.map(({ row }) => row);
}

/** Rows whose label or key contains the search words (any order, any case). */
export function filterRows(rows: FormRow[], query: string): FormRow[] {
	const words = query.trim().toLowerCase().split(WHITESPACE).filter(Boolean);
	if (words.length === 0) {
		return rows;
	}
	return rows.filter((row) => {
		const haystack = `${row.label} ${row.key}`.toLowerCase();
		return words.every((word) => haystack.includes(word));
	});
}

/**
 * New edits after the user sets `value` for `key`. A value equal to what the
 * draft already says (or to the default, for a key not in the file) drops
 * the edit, so nothing is written for it.
 */
export function setEdit(
	schema: ConfigFormSchema,
	draft: string,
	edits: FormEdits,
	key: string,
	value: string
): FormEdits {
	const inDraft = valuesOf(schema, draft).get(key);
	const field = schema.fields.find((f) => f.key === key);
	const untouched =
		inDraft === undefined
			? field !== undefined && value === field.default
			: value === inDraft;
	const next: Record<string, string> = { ...edits };
	if (untouched) {
		delete next[key];
	} else {
		next[key] = value;
	}
	return next;
}

/** The value "Reset to default" writes, in the file's own on/off style. */
export function defaultValueFor(
	schema: ConfigFormSchema,
	field: ConfigField,
	current: string
): string {
	if (field.type === "toggle") {
		const on = toggleState(field.default);
		if (on !== null) {
			return toggleValue(on, current, schema);
		}
	}
	return field.default;
}

/**
 * Keys whose value differs between two versions of the file and that only
 * take effect after a restart. Unknown keys count, to be safe.
 */
export function keysNeedingRestart(
	schema: ConfigFormSchema,
	before: string,
	after: string
): string[] {
	const old = valuesOf(schema, before);
	const next = valuesOf(schema, after);
	const keys = new Set([...old.keys(), ...next.keys()]);
	return [...keys].filter((key) => {
		if (old.get(key) === next.get(key)) {
			return false;
		}
		const field = schema.fields.find((f) => f.key === key);
		return field ? field.needsRestart : true;
	});
}
