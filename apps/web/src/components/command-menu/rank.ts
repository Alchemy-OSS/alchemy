/**
 * Fuzzy ranking for the command menu. Every word typed must match the
 * label, the detail (server name) or a keyword; better matches rank first.
 */

/** Text an entry can be found by. */
export interface Searchable {
	detail?: string;
	keywords: readonly string[];
	label: string;
}

const COMBINING_MARKS = /[̀-ͯ]/g;
const WORD_CHAR = /[\p{L}\p{N}]/u;
const WHITESPACE = /\s+/;

/** Lowercase without accents, so "Créeper" matches "creeper". */
export function normalize(text: string): string {
	return text.normalize("NFD").replace(COMBINING_MARKS, "").toLowerCase();
}

/** Split a query into normalized words. */
export function queryTokens(query: string): string[] {
	return normalize(query).trim().split(WHITESPACE).filter(Boolean);
}

function isWordStart(text: string, index: number): boolean {
	return index === 0 || !WORD_CHAR.test(text[index - 1] ?? "");
}

/**
 * Score of one normalized `token` against `text`: 100 exact, 80 prefix,
 * 60 start of a later word, 40 inside a word, 1 to 20 for letters in order
 * starting at a word start (fewer gaps score higher), 0 for no match.
 */
export function matchScore(token: string, text: string): number {
	if (!token) {
		return 0;
	}
	const haystack = normalize(text);
	if (!haystack) {
		return 0;
	}
	if (haystack === token) {
		return 100;
	}
	if (haystack.startsWith(token)) {
		return 80;
	}
	const index = haystack.indexOf(token);
	if (index > 0) {
		return isWordStart(haystack, index) ? 60 : 40;
	}
	return subsequenceScore(token, haystack);
}

function subsequenceScore(token: string, haystack: string): number {
	let best = 0;
	const first = token[0] ?? "";
	for (
		let start = haystack.indexOf(first);
		start !== -1;
		start = haystack.indexOf(first, start + 1)
	) {
		if (!isWordStart(haystack, start)) {
			continue;
		}
		let position = start;
		let gaps = 0;
		let matched = true;
		for (const char of token.slice(1)) {
			const found = haystack.indexOf(char, position + 1);
			if (found === -1) {
				matched = false;
				break;
			}
			if (found > position + 1) {
				gaps += 1;
			}
			position = found;
		}
		if (matched) {
			best = Math.max(best, Math.max(1, 20 - gaps * 3));
		}
	}
	return best;
}

/** Matches in the detail or keywords count a bit less than in the label. */
const SECONDARY_WEIGHT = 0.7;

/** Total score of `entry` for the query words; 0 when any word does not match. */
export function entryScore(entry: Searchable, tokens: readonly string[]) {
	let total = 0;
	for (const token of tokens) {
		let best = matchScore(token, entry.label);
		const secondary = entry.detail
			? [entry.detail, ...entry.keywords]
			: entry.keywords;
		for (const text of secondary) {
			best = Math.max(best, matchScore(token, text) * SECONDARY_WEIGHT);
		}
		if (best === 0) {
			return 0;
		}
		total += best;
	}
	return total;
}

export interface RankOptions<T> {
	/** Extra points for an entry (recent, current server); added only to matches. */
	boost?: (entry: T) => number;
	limit?: number;
	/** Stable order for ties (lower first). */
	order?: (entry: T) => number;
}

/** Entries matching every word of `query`, best first. */
export function rankEntries<T extends Searchable>(
	entries: readonly T[],
	query: string,
	options: RankOptions<T> = {}
): T[] {
	const tokens = queryTokens(query);
	if (tokens.length === 0) {
		return [];
	}
	const scored: { entry: T; index: number; score: number }[] = [];
	entries.forEach((entry, index) => {
		const score = entryScore(entry, tokens);
		if (score > 0) {
			scored.push({
				entry,
				index,
				score: score + (options.boost?.(entry) ?? 0),
			});
		}
	});
	scored.sort(
		(a, b) =>
			b.score - a.score ||
			(options.order?.(a.entry) ?? 0) - (options.order?.(b.entry) ?? 0) ||
			a.index - b.index
	);
	const ranked = scored.map((item) => item.entry);
	return options.limit === undefined ? ranked : ranked.slice(0, options.limit);
}
