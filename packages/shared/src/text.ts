/**
 * Small text patterns and helpers that many files need. Every app and
 * package reads them from here, so no file declares its own copy.
 */

/** One or more slashes at the end of a string. */
export const TRAILING_SLASHES = /\/+$/;

/** A run of whitespace, for splitting a line into words. */
export const WHITESPACE_RUN = /\s+/;

/** `https://host/path//` becomes `https://host/path`. */
export function stripTrailingSlashes(value: string): string {
	return value.replace(TRAILING_SLASHES, "");
}

/** Keep `value` inside `low` to `high`, both included. */
export function clamp(value: number, low: number, high: number): number {
	return Math.min(high, Math.max(low, value));
}
