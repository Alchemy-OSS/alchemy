/** The trimmed, non-empty entries of a comma-separated value. */
export function splitList(value: string | undefined | null): string[] {
	return (value ?? "")
		.split(",")
		.map((entry) => entry.trim())
		.filter(Boolean);
}

/** A trimmed env value, or null when it is unset or only whitespace. */
export const blank = (value: string | undefined | null): string | null =>
	value && value.trim() !== "" ? value.trim() : null;
