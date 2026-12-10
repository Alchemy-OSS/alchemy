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

/** "1", "true" or "yes" (any case): an on switch. */
export const truthy = (value: string | undefined | null): boolean =>
	["1", "true", "yes"].includes((value ?? "").trim().toLowerCase());

/** An env value as trimmed text (coerced numbers included); null when unset or blank. */
export const envText = (value: unknown): string | null =>
	value === undefined || value === null ? null : blank(String(value));

/** Throws `<name> <rule>` unless `ok`: a malformed value fails the boot. */
export function checkEnv(ok: boolean, name: string, rule: string): void {
	if (!ok) {
		throw new Error(`${name} ${rule}`);
	}
}

/** A sha256 digest in hex. */
export const SHA256_HEX = /^[0-9a-f]{64}$/;
