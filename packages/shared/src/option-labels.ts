/**
 * The name people read for an option whose stored value is a code
 * ("Europe" for Steam region "3"). Menus and pages show the name; the
 * stored value stays the code. Falls back to the value itself.
 */
export function optionLabel(
	variable: { optionLabels?: Record<string, string> },
	value: string
): string {
	return variable.optionLabels?.[value] ?? value;
}
