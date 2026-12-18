import { GAMES } from "@alchemy/shared/games";

import { effectiveVariables } from "../services/mods";

/**
 * `key = value`, `key: value` and Source-style `key "value"` lines whose key
 * looks secret (rcon.password, api_token, rcon_password, sv_setsteamaccount,
 * ...). The `=`/`:` form is tried first; the whitespace form never eats a
 * separator, so a line like `password =` with no value is left alone.
 *
 * The lines are those the pattern
 *
 *   /^(\s*["']?[\w.-]*(?:KEYWORD)[\w.-]*["']?(?:\s*[=:]\s*|\s+(?![=:])))\S.*$/gim
 *
 * matches, found by {@link secretLines} instead of the pattern itself: the
 * pattern backtracks quadratically (a long key of repeated keywords, or a
 * long run of blank lines), which froze the API on one large file. The scan
 * reads every character a bounded number of times.
 */
const SECRET_KEYWORD =
	/password|passwd|secret|token|api[_-]?key|private[_-]?key|setsteamaccount/i;
/** Leading whitespace of a line start (like `\s*` it may span blank lines). */
const WHITESPACE = /\s*/y;
/** The key: an optional quote, a run of key characters, an optional quote. */
const KEY = /["']?([\w.-]*)["']?/y;
/** The value: from its first non-space character to the end of its line. */
const VALUE = /\S.*/y;
/** Up to the next line terminator (`.` matches everything else). */
const REST_OF_LINE = /.*/y;
/** Shorter secret variable values are not scrubbed from free text. */
const MIN_SCRUB_CHARS = 4;

export const REDACTED = "[redacted]";
const SECRET_KEY = /^\s*["']?([\w.-]+)/;

/** A secret line: `[index, valueStart)` is key and separator, `[valueStart, end)` the value. */
interface SecretLine {
	end: number;
	index: number;
	valueStart: number;
}

function whitespaceEnd(content: string, from: number): number {
	WHITESPACE.lastIndex = from;
	WHITESPACE.test(content);
	return WHITESPACE.lastIndex;
}

/** The secret line whose key starts at `keyStart` (line start `index`), if any. */
function secretLineAt(
	content: string,
	index: number,
	keyStart: number
): SecretLine | null {
	KEY.lastIndex = keyStart;
	const key = KEY.exec(content)?.[1];
	if (!(key && SECRET_KEYWORD.test(key))) {
		return null;
	}
	const keyEnd = KEY.lastIndex;
	let valueStart = whitespaceEnd(content, keyEnd);
	const separator = content[valueStart];
	if (separator === "=" || separator === ":") {
		valueStart = whitespaceEnd(content, valueStart + 1);
	} else if (valueStart === keyEnd) {
		// Neither a separator nor whitespace after the key.
		return null;
	}
	VALUE.lastIndex = valueStart;
	if (!VALUE.test(content)) {
		// The content ends before a value.
		return null;
	}
	return { end: VALUE.lastIndex, index, valueStart };
}

/**
 * Every secret line of `content`, in order, in linear time. After a line
 * start that does not match, the line starts inside its leading whitespace
 * cannot match either (they reach the same key), so the scan continues
 * with the first line after that key.
 */
function* secretLines(content: string): Generator<SecretLine> {
	let lineStart = 0;
	while (lineStart < content.length) {
		const keyStart = whitespaceEnd(content, lineStart);
		const found = secretLineAt(content, lineStart, keyStart);
		if (found) {
			yield found;
		}
		REST_OF_LINE.lastIndex = found ? found.end : keyStart;
		REST_OF_LINE.test(content);
		lineStart = REST_OF_LINE.lastIndex + 1;
	}
}

/** Hide secret values before file content reaches the model (and can be echoed back). */
export function redactSecrets(content: string): string {
	let out = "";
	let last = 0;
	for (const line of secretLines(content)) {
		out += content.slice(last, line.valueStart) + REDACTED;
		last = line.end;
	}
	return last === 0 ? content : out + content.slice(last);
}

/**
 * The head of `text`, at most `max` characters, to cut a large input before
 * it is redacted. The cut never falls inside one of `secrets`: a value
 * that straddles it is left out whole, because {@link scrubValues} would not
 * recognise its remaining head.
 */
export function truncateForRedaction(
	text: string,
	max: number,
	secrets: readonly string[] = []
): string {
	if (text.length <= max) {
		return text;
	}
	let cut = max;
	let moved = true;
	while (moved) {
		moved = false;
		for (const value of secrets) {
			// Occurrences that start before the cut and end after it.
			const from = Math.max(0, cut - value.length + 1);
			const at = text.slice(from, cut + value.length - 1).indexOf(value);
			if (value.length > 1 && at !== -1) {
				cut = from + at;
				moved = true;
			}
		}
	}
	return text.slice(0, cut);
}

/**
 * The server's own non-empty secret variable values (generated RCON
 * passwords, GSLT tokens, ...), to scrub from tool output wherever they
 * appear, not only on recognisable `key = value` lines.
 */
export function secretVariableValues(
	server: Parameters<typeof effectiveVariables>[0]
): string[] {
	const secretKeys = new Set(
		(GAMES[server.gameId]?.variables ?? [])
			.filter((variable) => variable.type === "secret")
			.map((variable) => variable.key)
	);
	const values = Object.entries(effectiveVariables(server))
		.filter(
			([key, value]) => secretKeys.has(key) && value.length >= MIN_SCRUB_CHARS
		)
		.map(([, value]) => value);
	// Longest first, so a value containing another is replaced whole.
	return [...new Set(values)].sort((a, b) => b.length - a.length);
}

/** Replace every occurrence of the given secret values with `[redacted]`. */
export function scrubValues(text: string, values: readonly string[]): string {
	let out = text;
	for (const value of values) {
		out = out.replaceAll(value, REDACTED);
	}
	return out;
}

function secretKey(prefix: string): string {
	return SECRET_KEY.exec(prefix)?.[1]?.toLowerCase() ?? prefix.trim();
}

/**
 * Put the real secret values back into a file the model rewrote from its
 * redacted copy, so `[redacted]` placeholders never overwrite real secrets.
 */
export function restoreRedacted(next: string, original: string): string {
	const originals = new Map<string, string>();
	for (const match of secretLines(original)) {
		originals.set(
			secretKey(original.slice(match.index, match.valueStart)),
			original.slice(match.index, match.end)
		);
	}
	let out = "";
	let last = 0;
	for (const match of secretLines(next)) {
		const line = next.slice(match.index, match.end);
		const restored = line.trimEnd().endsWith(REDACTED)
			? originals.get(secretKey(next.slice(match.index, match.valueStart)))
			: undefined;
		out += next.slice(last, match.index) + (restored ?? line);
		last = match.end;
	}
	return last === 0 ? next : out + next.slice(last);
}

/**
 * A link as it may be kept in a log any member reads (#70): scheme, host
 * and path only. A login (`user:pass@`), a query (signed storage links) and
 * a fragment are dropped; an unparsable link keeps nothing.
 */
export function urlForLog(raw: string): string {
	try {
		const url = new URL(raw);
		return `${url.protocol}//${url.host}${url.pathname}`;
	} catch {
		return REDACTED;
	}
}
