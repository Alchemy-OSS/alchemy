import type { FileEntry } from "@alchemy/shared/protocol";

import { basename, dirname, extension, joinPath, normalizePath } from "./paths";

/**
 * Moving and copying (dialog, cut and paste, drag and drop), the path box,
 * quick access and recently opened files of the file manager.
 */

export type TransferMode = "move" | "copy";

export interface TransferItem {
	from: string;
	to: string;
}

export type TransferPlan =
	| { ok: true; items: TransferItem[] }
	| { ok: false; error: string };

/** Whether `path` is `ancestor` itself or lies inside it. */
export function isWithin(path: string, ancestor: string): boolean {
	return path === ancestor || path.startsWith(`${ancestor}/`);
}

/** Drop paths that lie inside another listed path: the folder takes them along. */
export function topLevelPaths(paths: readonly string[]): string[] {
	const unique = [...new Set(paths.map(normalizePath))].filter(Boolean);
	return unique.filter(
		(path) => !unique.some((other) => other !== path && isWithin(path, other))
	);
}

/**
 * What a move or copy of `paths` into the folder `destination` does, or why
 * it cannot be done. A copy into the same folder gets a "copy of" name.
 */
export function planTransfer(
	paths: readonly string[],
	destination: string,
	mode: TransferMode
): TransferPlan {
	const target = normalizePath(destination);
	const sources = topLevelPaths(paths);
	if (sources.length === 0) {
		return { error: "Nothing to move", ok: false };
	}
	if (sources.some((path) => isWithin(target, path))) {
		return {
			error:
				mode === "move"
					? "Can't move a folder into itself"
					: "Can't copy a folder into itself",
			ok: false,
		};
	}
	if (mode === "move" && sources.every((path) => dirname(path) === target)) {
		return { error: "Already in this folder", ok: false };
	}
	const items: TransferItem[] = [];
	for (const from of sources) {
		const name = basename(from);
		if (dirname(from) === target) {
			if (mode === "copy") {
				items.push({ from, to: joinPath(target, `copy of ${name}`) });
			}
			continue;
		}
		items.push({ from, to: joinPath(target, name) });
	}
	return { items, ok: true };
}

/** "Moved 3 items to /plugins" */
export function transferDoneLabel(
	mode: TransferMode,
	count: number,
	destination: string
): string {
	const verb = mode === "move" ? "Moved" : "Copied";
	return `${verb} ${count} item${count === 1 ? "" : "s"} to /${normalizePath(destination)}`;
}

/** Files cut or copied with Ctrl + X or Ctrl + C, waiting for Ctrl + V. */
export interface FileClipboard {
	mode: TransferMode;
	paths: string[];
}

/** "2 items cut" or "server.properties copied" */
export function clipboardLabel(clipboard: FileClipboard): string {
	const what =
		clipboard.paths.length === 1
			? basename(clipboard.paths[0] ?? "")
			: `${clipboard.paths.length} items`;
	return `${what} ${clipboard.mode === "move" ? "cut" : "copied"}`;
}

const BACKSLASHES = /\\/g;
const QUOTES = /^["']|["']$/g;

/**
 * A path typed or pasted into the path box, as a data-root relative path.
 * Takes "/plugins/Essentials", "plugins\Essentials" and quoted paths.
 */
export function parsePathInput(text: string): string {
	return normalizePath(
		text.trim().replace(QUOTES, "").replace(BACKSLASHES, "/")
	);
}

/**
 * The entry of `dir` that leads to `from`, or null when `from` is not below
 * `dir`. Back in a parent folder, the cursor rests on the folder you left.
 */
export function childToward(dir: string, from: string): string | null {
	const prefix = dir ? `${dir}/` : "";
	if (from === dir || !from.startsWith(prefix)) {
		return null;
	}
	const [first = ""] = from.slice(prefix.length).split("/");
	return first ? `${prefix}${first}` : null;
}

export interface QuickFile {
	label: string;
	path: string;
}

/** Files worth one click that the game catalog does not list as config. */
const EXTRA_QUICK_FILES: Record<string, QuickFile[]> = {
	"minecraft-bedrock": [],
	"minecraft-java": [
		{ label: "Banned players", path: "banned-players.json" },
		{ label: "Latest log", path: "logs/latest.log" },
	],
};

/** The files that matter for a game: its config files and the live log. */
export function quickAccessFiles(game: {
	configFiles: readonly QuickFile[];
	id: string;
}): QuickFile[] {
	const seen = new Set<string>();
	const out: QuickFile[] = [];
	for (const file of [
		...game.configFiles,
		...(EXTRA_QUICK_FILES[game.id] ?? []),
	]) {
		const path = normalizePath(file.path);
		if (!seen.has(path)) {
			seen.add(path);
			out.push({ label: file.label, path });
		}
	}
	return out;
}

/** How many recently opened files are kept per server. */
export const RECENT_FILES_MAX = 8;

export function recentFilesKey(serverId: string): string {
	return `alchemy:files:recent:${serverId}`;
}

/** The stored list of recent paths, newest first (empty when damaged). */
export function parseRecentFiles(raw: string | null | undefined): string[] {
	if (!raw) {
		return [];
	}
	try {
		const value: unknown = JSON.parse(raw);
		if (!Array.isArray(value)) {
			return [];
		}
		const paths = value
			.filter((item): item is string => typeof item === "string")
			.map(normalizePath)
			.filter(Boolean);
		return [...new Set(paths)].slice(0, RECENT_FILES_MAX);
	} catch {
		return [];
	}
}

/** `path` moved to the front of the recent list. */
export function addRecentFile(
	recent: readonly string[],
	path: string
): string[] {
	const normalized = normalizePath(path);
	if (!normalized) {
		return [...recent];
	}
	return [normalized, ...recent.filter((item) => item !== normalized)].slice(
		0,
		RECENT_FILES_MAX
	);
}

/** The recent list without files that were deleted (or lay in a deleted folder). */
export function dropRecentFiles(
	recent: readonly string[],
	removed: readonly string[]
): string[] {
	const gone = removed.map(normalizePath).filter(Boolean);
	return recent.filter((item) => !gone.some((path) => isWithin(item, path)));
}

/** The recent list after a rename or move of `from` to `to`. */
export function renameRecentFiles(
	recent: readonly string[],
	from: string,
	to: string
): string[] {
	const source = normalizePath(from);
	const target = normalizePath(to);
	return recent.map((item) =>
		isWithin(item, source) ? `${target}${item.slice(source.length)}` : item
	);
}

/** Recent files to show: not the ones quick access already lists. */
export function visibleRecentFiles(
	recent: readonly string[],
	quick: readonly QuickFile[],
	limit = 5
): string[] {
	const listed = new Set(quick.map((file) => file.path));
	return recent.filter((path) => !listed.has(path)).slice(0, limit);
}

const CONFIG_EXTENSIONS = new Set([
	"cfg",
	"conf",
	"env",
	"ini",
	"json",
	"json5",
	"properties",
	"toml",
	"vdf",
	"yaml",
	"yml",
]);

const LOG_DIR = /(^|\/)(logs|crash-reports)\//;

/**
 * Whether a restart is the usual next step after saving this file: a config
 * file the game reads at start. Logs and plain text are not.
 */
export function restartAfterSave(
	path: string,
	configFiles: readonly { path: string }[] = []
): boolean {
	const normalized = normalizePath(path);
	if (configFiles.some((file) => normalizePath(file.path) === normalized)) {
		return true;
	}
	if (LOG_DIR.test(`${normalized}/`) || LOG_DIR.test(normalized)) {
		return false;
	}
	return CONFIG_EXTENSIONS.has(extension(normalized));
}

/** Most files one "Download" click starts; more than this asks to compress. */
export const BULK_DOWNLOAD_MAX = 10;

/** The agent lists at most this many entries, so more may be there. */
export const FULL_LISTING = 10_000;

/** Why `path` cannot be downloaded, given its folder's list; null when it can. */
export function downloadProblem(
	entries: readonly Pick<FileEntry, "linkTo" | "path" | "type">[],
	path: string
): string | null {
	const entry = entries.find((item) => item.path === path);
	if (!entry) {
		return entries.length >= FULL_LISTING ? null : "It is no longer there";
	}
	const kind = entry.linkTo ?? entry.type;
	if (kind === "directory") {
		return "It is a folder. Compress it first";
	}
	return kind === "file"
		? null
		: "It is a link that leads nowhere or out of this server's files";
}
