/**
 * The FastDL lines in a Source `server.cfg`. The game runs that file on
 * every map change, so the address stays set after a restart. Only the
 * lines between our two markers are ever changed or removed.
 */
const START = "// --- FastDL, set by the panel ---";
const END = "// --- end of FastDL ---";

const LINE_BREAK = /\r?\n/;
/** Our own two settings, for a block that lost its end marker. */
const OUR_SETTING = /^\s*(?:sv_allowdownload\s+1|sv_downloadurl\s+"[^"]*")\s*$/;
const DOWNLOAD_URL = /^\s*sv_downloadurl\s+(?:"([^"]*)"|(\S+))/i;
/** An address that is safe to put in a console command. */
const PLAIN_URL = /^https?:\/\/[\w.~:/%@+-]+$/i;

const eolOf = (text: string): string => (text.includes("\r\n") ? "\r\n" : "\n");

/** `text` without our lines; the same string when they are not in it. */
export function withoutFastDlBlock(text: string): string {
	if (!text.includes(START)) {
		return text;
	}
	const lines = text.split(LINE_BREAK);
	const kept: string[] = [];
	for (let at = 0; at < lines.length; at += 1) {
		if (lines[at]?.trim() !== START) {
			kept.push(lines[at] ?? "");
			continue;
		}
		while (OUR_SETTING.test(lines[at + 1] ?? "")) {
			at += 1;
		}
		if (lines[at + 1]?.trim() === END) {
			at += 1;
		}
	}
	return kept.join(eolOf(text));
}

/** `text` with our lines at the end, where they win over earlier ones. */
export function withFastDlBlock(text: string, url: string): string {
	const eol = eolOf(text);
	const rest = withoutFastDlBlock(text);
	const gap = rest === "" || rest.endsWith("\n") ? "" : eol;
	return `${rest}${gap}${[
		START,
		"sv_allowdownload 1",
		`sv_downloadurl "${url}"`,
		END,
	].join(eol)}${eol}`;
}

/** The address the owner set themselves, "" for none (or one we would not repeat). */
export function ownDownloadUrl(text: string): string {
	let url = "";
	for (const line of withoutFastDlBlock(text).split(LINE_BREAK)) {
		const match = DOWNLOAD_URL.exec(line);
		if (match) {
			url = match[1] ?? match[2] ?? "";
		}
	}
	return PLAIN_URL.test(url) ? url : "";
}
