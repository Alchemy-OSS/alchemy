/** A trimmed env value, or null when it is unset or only whitespace. */
export const blank = (value: string | undefined | null): string | null =>
	value && value.trim() !== "" ? value.trim() : null;
