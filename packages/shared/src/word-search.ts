/**
 * The search rule of the long lists on the site and the docs (games first):
 * each word typed must start a word of an item's text, in any order and any
 * case. Items whose text starts with the search come first, so "val" puts
 * Valheim on top and does not match every "survival" game.
 */

const NOT_WORD = /[^\p{L}\p{N}]+/u;

/** The words of a search, lower case, empty for a blank search. */
export function queryWords(query: string): string[] {
	return query.toLowerCase().split(NOT_WORD).filter(Boolean);
}

/** Whether every word of a search starts a word of the text. */
export function matchesQuery(text: string, query: string): boolean {
	const words = text.toLowerCase().split(NOT_WORD);
	return queryWords(query).every((typed) =>
		words.some((word) => word.startsWith(typed))
	);
}

/**
 * The items that match a search: those whose text starts with the search
 * come first, the rest keep their given order. All of them for a blank one.
 */
export function searchItems<T>(
	items: readonly T[],
	query: string,
	textOf: (item: T) => string
): T[] {
	const lead = queryWords(query).join(" ");
	if (lead === "") {
		return [...items];
	}
	const first: T[] = [];
	const rest: T[] = [];
	for (const item of items) {
		const text = textOf(item);
		if (matchesQuery(text, query)) {
			const words = queryWords(text).join(" ");
			(words.startsWith(lead) ? first : rest).push(item);
		}
	}
	return [...first, ...rest];
}
