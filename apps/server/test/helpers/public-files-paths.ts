import { PUBLIC_NAME_MAX_CHARS } from "../../src/services/public-files/paths";
import type { PublicFileStore } from "../../src/services/public-files/types";

/** Shared cases of the public file store tests: hostile and literal names, and reading a stored file as text. */

/** Names an attacker would try. Every one must be refused before any storage call. */
export const HOSTILE_PATHS: readonly [string, string][] = [
	["parent folder", "../secret.txt"],
	["bare parent folder", ".."],
	["parent folder in the middle", "a/../b.txt"],
	["two parent folders", "a/../../b.txt"],
	["parent folder at the end", "a/.."],
	["absolute POSIX path", "/etc/passwd"],
	["double slash start", "//host/share/x"],
	["Windows drive with back slashes", "C:\\Windows\\win.ini"],
	["Windows drive with slashes", "C:/Windows/win.ini"],
	["back slash", "a\\b.txt"],
	["back slash parent folder", "..\\secret.txt"],
	["UNC path", "\\\\host\\share\\x"],
	["current folder part", "a/./b.txt"],
	["leading current folder", "./a.txt"],
	["bare current folder", "."],
	["empty part", "a//b.txt"],
	["trailing slash", "a/"],
	["empty", ""],
	["dotfile", ".env"],
	["hidden folder", "a/.git/config"],
	["null byte", "a\u0000.png"],
	["null byte before an extension", "evil.html\u0000.png"],
	["line feed", "a\nb.txt"],
	["carriage return", "a\rb.txt"],
	["tab", "a\tb.txt"],
	["escape", "a\u001bb.txt"],
	["delete character", "a\u007fb.txt"],
	["C1 control", "a\u0085b.txt"],
	["right to left override", "a\u202egnp.exe"],
	["zero width space", "a\u200bb.txt"],
	["line separator", "a\u2028b.txt"],
	["byte order mark", "\ufeffa.txt"],
	["name over the limit", `${"x".repeat(PUBLIC_NAME_MAX_CHARS + 1)}.zip`],
	["path over the limit", `${"ab/".repeat(200)}c.txt`],
	["too many folders", `${"a/".repeat(20)}b.txt`],
	["Windows device name", "CON"],
	["Windows device name with an extension", "nul.txt"],
	["Windows device name in a folder", "maps/aux.bsp"],
	["serial port name", "com1.png"],
	["trailing dot", "a.txt."],
	["trailing space", "a.txt "],
	["leading space", " a.txt"],
	["folder with a trailing dot", "a./b.txt"],
	["alternate data stream", "a.txt:hidden"],
	["wildcard", "a*.txt"],
	["question mark", "a?.txt"],
	["angle bracket", "a<b>.txt"],
	["pipe", "a|b.txt"],
	["double quote", 'a"b.txt'],
	["decomposed accent (not NFC)", "e\u0301.txt"],
];

/** Odd but harmless names: they are plain text, so they must simply stay inside the tenant. */
export const LITERAL_PATHS = [
	"%2e%2e/secret.txt",
	"%2Fetc%2Fpasswd",
	"a%2f..%2fx",
	"\uff0e\uff0e/x.txt",
	"a..b/c.txt",
	"maps/de_dust2.bsp.bz2",
	"caf\u00e9.png",
];

export async function text(
	store: PublicFileStore,
	path: string,
	range?: {
		end: number;
		start: number;
	}
): Promise<string | null> {
	const body = await store.get(path, range);
	return body ? await new Response(body.stream).text() : null;
}
