import type {
	ConfigChoice,
	ConfigChoiceField,
	ConfigGroup,
	ConfigNumberField,
	ConfigTextField,
	ConfigToggleField,
} from "./types";

/**
 * Short builders for schema fields. Every field needs a restart unless the
 * extra options say otherwise.
 */

type Extra = Partial<
	Pick<ConfigTextField, "legacy" | "managedBy" | "needsRestart" | "secret">
>;

interface Base {
	default: string;
	group: ConfigGroup;
	help: string;
	key: string;
	label: string;
}

export function textField(base: Base, extra: Extra = {}): ConfigTextField {
	return { needsRestart: true, ...base, ...extra, type: "text" };
}

export function toggleField(base: Base, extra: Extra = {}): ConfigToggleField {
	return { needsRestart: true, ...base, ...extra, type: "toggle" };
}

export function numberField(
	base: Base,
	range: Pick<ConfigNumberField, "integer" | "max" | "min"> = {},
	extra: Extra = {}
): ConfigNumberField {
	return { needsRestart: true, ...base, ...range, ...extra, type: "number" };
}

export function choiceField(
	base: Base,
	options: ConfigChoice[],
	extra: Extra = {}
): ConfigChoiceField {
	return { needsRestart: true, ...base, ...extra, options, type: "choice" };
}
