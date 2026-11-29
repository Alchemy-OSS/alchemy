import type { ConfigDialect } from "./types";

/**
 * Lossless reader and writer for game config files. Every physical line is
 * kept with its own line ending, so writing back an unchanged file returns
 * the same text byte for byte, and changing one setting rewrites one line.
 */

/** One physical line and the line ending that followed it ("" on the last line). */
export interface ConfigLine {
	eol: string;
	text: string;
}

/** A `key = value` setting found in the file. */
export interface ConfigEntry {
	/** Index of the last physical line of the setting (a Java line can continue). */
	end: number;
	key: string;
	/** Raw text before the value on the first line (indent, key, separator). */
	prefix: string;
	/** The value was written in double quotes (Source cfg only). */
	quoted: boolean;
	/** Raw text of the value as written. */
	rawValue: string;
	/** Index of the first physical line of the setting. */
	start: number;
	/** Raw text after the value (spaces and a trailing `//` comment). */
	suffix: string;
	/** Decoded value. */
	value: string;
}

export interface ParsedConfig {
	dialect: ConfigDialect;
	entries: ConfigEntry[];
	/** Line ending used for new lines: the first one in the file, else "\n". */
	eol: string;
	lines: ConfigLine[];
}

const BOM = String.fromCharCode(0xfe_ff);
const PROPERTY_SPACE = new Set([" ", "\t", "\f"]);
const CFG_SPACE = new Set([" ", "\t"]);
const CFG_KEY = /^[A-Za-z_][A-Za-z0-9_.]*$/;
const CFG_REST = /^[ \t]*(\/\/.*)?$/;
const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;
const HEX_DIGIT = /^[0-9a-fA-F]$/;
const CFG_NEEDS_QUOTES = /[\s;]/;

/**
 * Source console commands that can sit in a cfg file with one argument but
 * are not settings, so the form leaves those lines alone.
 */
const CFG_COMMANDS = new Set([
	"addip",
	"alias",
	"banid",
	"banip",
	"bind",
	"changelevel",
	"echo",
	"exec",
	"host_workshop_collection",
	"host_workshop_map",
	"kickid",
	"log",
	"logaddress_add",
	"logaddress_add_http",
	"map",
	"removeid",
	"removeip",
	"say",
	"sv_setsteamaccount",
	"writeid",
	"writeip",
]);

/** Split text into physical lines, keeping each line ending ("\r\n", "\n" or "\r"). */
export function splitLines(text: string): ConfigLine[] {
	const lines: ConfigLine[] = [];
	let index = 0;
	while (index < text.length) {
		let end = index;
		while (end < text.length && text[end] !== "\n" && text[end] !== "\r") {
			end += 1;
		}
		let eol = "";
		if (text[end] === "\r") {
			eol = text[end + 1] === "\n" ? "\r\n" : "\r";
		} else if (text[end] === "\n") {
			eol = "\n";
		}
		lines.push({ eol, text: text.slice(index, end) });
		index = end + eol.length;
	}
	return lines;
}

/** Join lines back into text. */
export function joinLines(lines: ConfigLine[]): string {
	let out = "";
	for (const line of lines) {
		out += line.text + line.eol;
	}
	return out;
}

function firstEol(lines: ConfigLine[]): string {
	return lines.find((line) => line.eol !== "")?.eol ?? "\n";
}

function bomOffset(lines: ConfigLine[], index: number): number {
	return index === 0 && lines[0]?.text.startsWith(BOM) ? BOM.length : 0;
}

function hexDigit(char: string | undefined): boolean {
	return char !== undefined && HEX_DIGIT.test(char);
}

/** Undo java.util.Properties escapes (`\:`, `\=`, `\\`, `\t`, `\uXXXX`, ...). */
export function unescapeJavaProperty(raw: string): string {
	let out = "";
	let index = 0;
	while (index < raw.length) {
		const char = raw[index] as string;
		if (char !== "\\" || index === raw.length - 1) {
			out += char;
			index += 1;
			continue;
		}
		const next = raw[index + 1] as string;
		index += 2;
		switch (next) {
			case "t":
				out += "\t";
				break;
			case "n":
				out += "\n";
				break;
			case "r":
				out += "\r";
				break;
			case "f":
				out += "\f";
				break;
			case "u": {
				const hex = raw.slice(index, index + 4);
				if (hex.length === 4 && [...hex].every((c) => hexDigit(c))) {
					out += String.fromCharCode(Number.parseInt(hex, 16));
					index += 4;
				} else {
					out += "u";
				}
				break;
			}
			default:
				out += next;
		}
	}
	return out;
}

/**
 * Escape a value the way java.util.Properties#store does: backslash, `=`,
 * `:`, `#`, `!`, a leading space, control characters, and anything outside
 * printable ASCII as `\uXXXX` (read back the same way whatever the charset).
 */
export function escapeJavaPropertyValue(value: string): string {
	let out = "";
	for (let index = 0; index < value.length; index += 1) {
		const char = value[index] as string;
		const code = value.charCodeAt(index);
		switch (char) {
			case "\\":
				out += "\\\\";
				break;
			case " ":
				out += index === 0 ? "\\ " : " ";
				break;
			case "\t":
				out += "\\t";
				break;
			case "\n":
				out += "\\n";
				break;
			case "\r":
				out += "\\r";
				break;
			case "\f":
				out += "\\f";
				break;
			case "=":
			case ":":
			case "#":
			case "!":
				out += `\\${char}`;
				break;
			default:
				out +=
					code < 0x20 || code > 0x7e
						? `\\u${code.toString(16).toUpperCase().padStart(4, "0")}`
						: char;
		}
	}
	return out;
}

/** A line that ends in an odd number of backslashes continues on the next line. */
function continues(text: string): boolean {
	let count = 0;
	while (count < text.length && text.at(-(1 + count)) === "\\") {
		count += 1;
	}
	return count % 2 === 1;
}

function skipSpace(text: string, from: number, space: Set<string>): number {
	let index = from;
	while (index < text.length && space.has(text[index] as string)) {
		index += 1;
	}
	return index;
}

/** Where the key ends and the value starts in a logical Java properties line. */
function splitJavaKey(logical: string): { keyEnd: number; valueStart: number } {
	let keyEnd = 0;
	let valueStart = logical.length;
	let hasSeparator = false;
	let escaped = false;
	while (keyEnd < logical.length) {
		const char = logical[keyEnd] as string;
		if (!escaped && (char === "=" || char === ":")) {
			valueStart = keyEnd + 1;
			hasSeparator = true;
			break;
		}
		if (!escaped && PROPERTY_SPACE.has(char)) {
			valueStart = keyEnd + 1;
			break;
		}
		escaped = char === "\\" ? !escaped : false;
		keyEnd += 1;
	}
	while (valueStart < logical.length) {
		const char = logical[valueStart] as string;
		if (!PROPERTY_SPACE.has(char)) {
			if (hasSeparator || (char !== "=" && char !== ":")) {
				break;
			}
			hasSeparator = true;
		}
		valueStart += 1;
	}
	return { keyEnd, valueStart };
}

function parseJava(lines: ConfigLine[]): ConfigEntry[] {
	const entries: ConfigEntry[] = [];
	let index = 0;
	while (index < lines.length) {
		const start = index;
		const first = (lines[index] as ConfigLine).text;
		const begin = skipSpace(first, bomOffset(lines, index), PROPERTY_SPACE);
		index += 1;
		if (begin >= first.length || first[begin] === "#" || first[begin] === "!") {
			continue;
		}
		let logical = first.slice(begin);
		let firstLength = logical.length;
		let current = first;
		let end = start;
		if (continues(current)) {
			firstLength -= 1;
		}
		while (continues(current) && index < lines.length) {
			current = (lines[index] as ConfigLine).text;
			logical =
				logical.slice(0, -1) +
				current.slice(skipSpace(current, 0, PROPERTY_SPACE));
			end = index;
			index += 1;
		}
		if (continues(current)) {
			// Trailing backslash on the last line: Java drops it.
			logical = logical.slice(0, -1);
		}
		const { keyEnd, valueStart } = splitJavaKey(logical);
		if (keyEnd === 0 || valueStart > firstLength) {
			continue;
		}
		const rawValue = logical.slice(valueStart);
		entries.push({
			end,
			key: unescapeJavaProperty(logical.slice(0, keyEnd)),
			prefix: first.slice(0, begin + valueStart),
			quoted: false,
			rawValue,
			start,
			suffix: "",
			value: unescapeJavaProperty(rawValue),
		});
	}
	return entries;
}

function parseBedrock(lines: ConfigLine[]): ConfigEntry[] {
	const entries: ConfigEntry[] = [];
	for (const [index, { text }] of lines.entries()) {
		const begin = skipSpace(text, bomOffset(lines, index), PROPERTY_SPACE);
		if (begin >= text.length || text[begin] === "#") {
			continue;
		}
		const equals = text.indexOf("=", begin);
		if (equals < 0) {
			continue;
		}
		const key = text.slice(begin, equals).trim();
		if (key === "") {
			continue;
		}
		const after = text.slice(equals + 1);
		const lead = after.length - after.trimStart().length;
		const trail = after.length - after.trimEnd().length;
		const rawValue = after.slice(lead, after.length - trail);
		entries.push({
			end: index,
			key,
			prefix: text.slice(0, equals + 1 + lead),
			quoted: false,
			rawValue,
			start: index,
			suffix: trail > 0 ? after.slice(after.length - trail) : "",
			value: rawValue,
		});
	}
	return entries;
}

function readCfgValue(
	text: string,
	from: number
): { end: number; quoted: boolean; value: string } | null {
	if (text[from] === '"') {
		const close = text.indexOf('"', from + 1);
		if (close < 0) {
			return null;
		}
		return { end: close + 1, quoted: true, value: text.slice(from + 1, close) };
	}
	let end = from;
	while (
		end < text.length &&
		!CFG_SPACE.has(text[end] as string) &&
		text[end] !== ";" &&
		text[end] !== '"' &&
		!text.startsWith("//", end)
	) {
		end += 1;
	}
	return end === from
		? null
		: { end, quoted: false, value: text.slice(from, end) };
}

function parseCfgLine(
	text: string,
	offset: number,
	index: number
): ConfigEntry | null {
	const begin = skipSpace(text, offset, CFG_SPACE);
	let keyEnd = begin;
	while (
		keyEnd < text.length &&
		!CFG_SPACE.has(text[keyEnd] as string) &&
		text[keyEnd] !== '"' &&
		text[keyEnd] !== ";"
	) {
		keyEnd += 1;
	}
	const key = text.slice(begin, keyEnd);
	if (!CFG_KEY.test(key) || CFG_COMMANDS.has(key.toLowerCase())) {
		return null;
	}
	const valueStart = skipSpace(text, keyEnd, CFG_SPACE);
	if (valueStart === keyEnd && text[valueStart] !== '"') {
		return null;
	}
	const value = readCfgValue(text, valueStart);
	if (!value) {
		return null;
	}
	const suffix = text.slice(value.end);
	if (!CFG_REST.test(suffix)) {
		return null;
	}
	return {
		end: index,
		key,
		prefix: text.slice(0, valueStart),
		quoted: value.quoted,
		rawValue: text.slice(valueStart, value.end),
		start: index,
		suffix,
		value: value.value,
	};
}

function parseCfg(lines: ConfigLine[]): ConfigEntry[] {
	const entries: ConfigEntry[] = [];
	for (const [index, line] of lines.entries()) {
		const entry = parseCfgLine(line.text, bomOffset(lines, index), index);
		if (entry) {
			entries.push(entry);
		}
	}
	return entries;
}

function parseEntries(
	lines: ConfigLine[],
	dialect: ConfigDialect
): ConfigEntry[] {
	switch (dialect) {
		case "java-properties":
			return parseJava(lines);
		case "bedrock-properties":
			return parseBedrock(lines);
		default:
			return parseCfg(lines);
	}
}

/** Parse a config file. Lines that are not settings are kept as they are. */
export function parseConfig(
	text: string,
	dialect: ConfigDialect
): ParsedConfig {
	const lines = splitLines(text);
	return {
		dialect,
		entries: parseEntries(lines, dialect),
		eol: firstEol(lines),
		lines,
	};
}

/**
 * Current value of every key. When a key is set twice the last one wins,
 * the same as the games do. The map keeps the order keys first appear in.
 */
export function configValues(parsed: ParsedConfig): Map<string, string> {
	const values = new Map<string, string>();
	for (const entry of parsed.entries) {
		values.set(entry.key, entry.value);
	}
	return values;
}

function needsCfgQuotes(value: string): boolean {
	return value === "" || CFG_NEEDS_QUOTES.test(value) || value.includes("//");
}

/** Text written for a value in a dialect. */
export function encodeConfigValue(
	dialect: ConfigDialect,
	value: string,
	quoted = false
): string {
	switch (dialect) {
		case "java-properties":
			return escapeJavaPropertyValue(value);
		case "bedrock-properties":
			return value;
		default:
			return quoted || needsCfgQuotes(value) ? `"${value}"` : value;
	}
}

function escapeJavaKey(key: string): string {
	return escapeJavaPropertyValue(key).replaceAll(" ", "\\ ");
}

function newLineFor(
	dialect: ConfigDialect,
	key: string,
	value: string
): string {
	switch (dialect) {
		case "java-properties":
			return `${escapeJavaKey(key)}=${escapeJavaPropertyValue(value)}`;
		case "bedrock-properties":
			return `${key}=${value}`;
		default:
			return `${key} ${encodeConfigValue(dialect, value)}`;
	}
}

/** A commented-out `#key=value` line (as shipped in Bedrock's file) to switch back on. */
function commentedLine(
	lines: ConfigLine[],
	dialect: ConfigDialect,
	key: string
): number {
	if (dialect === "source-cfg") {
		return -1;
	}
	const marks = dialect === "java-properties" ? "[#!]" : "#";
	const escaped = key.replace(REGEX_SPECIAL, "\\$&");
	const pattern = new RegExp(
		`^[ \\t]*${marks}[ \\t]*${escaped}[ \\t]*=\\S*[ \\t]*$`
	);
	return lines.findIndex((line, index) =>
		pattern.test(line.text.slice(bomOffset(lines, index)))
	);
}

function setOne(
	lines: ConfigLine[],
	dialect: ConfigDialect,
	key: string,
	value: string
): ConfigLine[] {
	const entry = parseEntries(lines, dialect).findLast((e) => e.key === key);
	const next = [...lines];
	if (entry) {
		const text =
			entry.prefix +
			encodeConfigValue(dialect, value, entry.quoted) +
			entry.suffix;
		const { eol } = lines[entry.end] as ConfigLine;
		next.splice(entry.start, entry.end - entry.start + 1, { eol, text });
		return next;
	}
	const added = newLineFor(dialect, key, value);
	const commented = commentedLine(lines, dialect, key);
	if (commented >= 0) {
		const line = lines[commented] as ConfigLine;
		const bom = commented === 0 && line.text.startsWith(BOM) ? BOM : "";
		next[commented] = { eol: line.eol, text: bom + added };
		return next;
	}
	const last = next.at(-1);
	if (!last) {
		return [{ eol: "\n", text: added }];
	}
	const eol = firstEol(lines);
	next[next.length - 1] = {
		eol: last.eol === "" ? eol : last.eol,
		text: last.text,
	};
	next.push({ eol: last.eol, text: added });
	return next;
}

/**
 * Write changed values back into the text. Each existing key changes only
 * its own line (the last one when a key is set twice). A missing key
 * switches a commented-out `#key=value` line back on when there is one, or
 * is added at the end.
 */
export function applyConfigChanges(
	text: string,
	dialect: ConfigDialect,
	changes: Iterable<[string, string]> | Record<string, string>
): string {
	const pairs: Iterable<[string, string]> =
		Symbol.iterator in changes
			? (changes as Iterable<[string, string]>)
			: Object.entries(changes);
	let lines = splitLines(text);
	for (const [key, value] of pairs) {
		lines = setOne(lines, dialect, key, value);
	}
	return joinLines(lines);
}
