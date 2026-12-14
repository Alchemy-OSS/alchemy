/**
 * Filters, sorts and tabs that live in the address (`?genre=survival`), so a
 * reload, Back and Forward and a shared link all show the same view. The
 * default value is never written: a page with every filter at its default
 * keeps a bare address.
 */

/**
 * Fired after this app changes the address itself (see `lib/panel/address.ts`);
 * the browser only fires `popstate` for Back and Forward.
 */
export const ADDRESS_EVENT = "alchemy:address";

/** `search` (`?a=1` or empty) with `name` set to `value`, or removed at `fallback`. */
export function searchWith(
	search: string,
	name: string,
	value: string,
	fallback: string
): string {
	const params = new URLSearchParams(search);
	if (value === fallback || value === "") {
		params.delete(name);
	} else {
		params.set(name, value);
	}
	const text = params.toString();
	return text ? `?${text}` : "";
}

/** A parser that accepts one of `allowed` and reads anything else as `fallback`. */
export function oneOf<T extends string>(
	allowed: readonly T[],
	fallback: T
): (raw: string | null) => T {
	const known = new Set<string>(allowed);
	return (raw) => (raw !== null && known.has(raw) ? (raw as T) : fallback);
}

/** A parser for a free value (an id): any non-empty text, else `fallback`. */
export function anyText(fallback: string): (raw: string | null) => string {
	return (raw) => (raw ? raw : fallback);
}
