import { lstat, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	type BackupExcludeMatcher,
	type BackupExcludeSettings,
	BackupExcludeSettingsSchema,
	type ExcludeDecision,
} from "@alchemy/shared/backup-exclude";
import type { FileSink } from "bun";
import { createLogger } from "./log";
import { configuredHiddenNames } from "./paths";

const log = createLogger("backup-exclude");

/**
 * The per-server list, in the backups directory on the Volume (root owned,
 * noexec, out of the game's reach). No `.json` suffix, so the backup
 * listing never reads it as backup metadata.
 */
export const EXCLUDE_FILE = ".backup-exclude";

/** A folder holding one of these is a world (Java, split dimensions, Bedrock). */
const WORLD_MARKERS = ["level.dat", "region", "DIM-1", "DIM1", "db"] as const;
/** Bedrock keeps its worlds one level down. */
const BEDROCK_WORLDS_DIR = "worlds";

/**
 * `settings` plus the files that hold keys or passwords on an adopted server
 * (`AGENT_HIDDEN_NAMES`): never archived, and kept in place by a restore.
 */
export function withHiddenPatterns(
	settings: BackupExcludeSettings
): BackupExcludeSettings {
	const names = configuredHiddenNames();
	if (names.length === 0) {
		return settings;
	}
	const hidden = names.map((name) => `*${name}*`);
	return {
		...settings,
		patterns: [...new Set([...settings.patterns, ...hidden])],
	};
}

/** The stored list; null when the file does not exist yet. A broken file reads as empty. */
export async function readExcludeSettings(
	backupDir: string
): Promise<BackupExcludeSettings | null> {
	let text: string;
	try {
		text = await readFile(join(backupDir, EXCLUDE_FILE), "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") {
			return null;
		}
		throw error;
	}
	try {
		const parsed = BackupExcludeSettingsSchema.safeParse(JSON.parse(text));
		if (parsed.success) {
			return parsed.data;
		}
	} catch {
		// Falls through to the warning below.
	}
	log.warn("the backup exclude list is unreadable; backing up everything");
	return { patterns: [], presets: [] };
}

/** Replace the stored list (write to a temp file, then rename). */
export async function writeExcludeSettings(
	backupDir: string,
	settings: BackupExcludeSettings
): Promise<void> {
	const path = join(backupDir, EXCLUDE_FILE);
	const temp = `${path}.tmp`;
	await writeFile(temp, JSON.stringify(settings, null, 2), { mode: 0o600 });
	await rename(temp, path);
}

async function exists(path: string): Promise<boolean> {
	try {
		await lstat(path);
		return true;
	} catch {
		return false;
	}
}

async function isWorldDir(abs: string): Promise<boolean> {
	for (const marker of WORLD_MARKERS) {
		if (await exists(join(abs, marker))) {
			return true;
		}
	}
	return false;
}

async function subdirs(dir: string): Promise<string[]> {
	try {
		const entries = await readdir(dir, { withFileTypes: true });
		// Dirent types come from lstat semantics: a symlink is never a directory here.
		return entries.filter((entry) => entry.isDirectory()).map((e) => e.name);
	} catch {
		return [];
	}
}

/**
 * World folders below `root` (relative paths): top-level folders and
 * `worlds/*` holding `level.dat`, `region`, `DIM-1`, `DIM1` or `db`. Only
 * names and file types are read, never file content; symlinks are skipped.
 */
export async function findWorldRoots(root: string): Promise<string[]> {
	const roots: string[] = [];
	for (const name of await subdirs(root)) {
		if (await isWorldDir(join(root, name))) {
			roots.push(name);
		}
		if (name === BEDROCK_WORLDS_DIR) {
			for (const world of await subdirs(join(root, name))) {
				if (await isWorldDir(join(root, name, world))) {
					roots.push(`${name}/${world}`);
				}
			}
		}
	}
	return roots;
}

/**
 * `find` arguments with literal exclusions added to the prune group, so
 * folders left out as a whole are not walked: own literal patterns
 * (`-name` for a bare name, `-path` from the main folder) and the presets'
 * prunable folders (map tiles). Wildcard patterns are left to
 * {@link ExcludeStreamFilter}.
 */
export function excludeFindArgs(
	base: readonly string[],
	matcher: BackupExcludeMatcher
): string[] {
	const extra: string[] = [];
	for (const pattern of matcher.own) {
		if (pattern.literal === null) {
			continue;
		}
		if (pattern.anchored) {
			extra.push("-o", "-path", `./${pattern.literal}`);
		} else {
			extra.push("-o", "-name", pattern.literal);
		}
	}
	for (const pattern of matcher.prunable) {
		extra.push("-o", "-path", `./${pattern.literal}`);
	}
	const close = base.indexOf(")");
	if (extra.length === 0 || close === -1) {
		return [...base];
	}
	return [...base.slice(0, close), ...extra, ...base.slice(close)];
}

const NUL = 0;
const decoder = new TextDecoder("utf-8", { fatal: false });

function concat(parts: Uint8Array[]): Uint8Array {
	if (parts.length === 1) {
		return parts[0] as Uint8Array;
	}
	let size = 0;
	for (const part of parts) {
		size += part.byteLength;
	}
	const out = new Uint8Array(size);
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.byteLength;
	}
	return out;
}

function parentOf(rel: string): string {
	const slash = rel.lastIndexOf("/");
	return slash === -1 ? "" : rel.slice(0, slash);
}

/**
 * Filters the NUL separated `find` listing (`./a/b\0`) before `tar
 * --files-from`. `find` lists a folder before what it holds, so the
 * decisions of the current folder chain are kept on a stack. Names are
 * matched as UTF-8, but the original bytes are passed on unchanged.
 */
export class ExcludeStreamFilter {
	/** Entries left out so far. */
	dropped = 0;
	readonly matcher: BackupExcludeMatcher;
	private rest: Uint8Array = new Uint8Array(0);
	private readonly stack: { decision: ExcludeDecision; path: string }[] = [];

	constructor(matcher: BackupExcludeMatcher) {
		this.matcher = matcher;
	}

	/** Feed a chunk; returns the kept entries, each ending with NUL. */
	push(chunk: Uint8Array): Uint8Array {
		const data =
			this.rest.byteLength === 0 ? chunk : concat([this.rest, chunk]);
		const kept: Uint8Array[] = [];
		let start = 0;
		let end = data.indexOf(NUL, start);
		while (end !== -1) {
			if (this.keep(data.subarray(start, end))) {
				kept.push(data.subarray(start, end + 1));
			}
			start = end + 1;
			end = data.indexOf(NUL, start);
		}
		this.rest = data.slice(start);
		return kept.length === 0 ? new Uint8Array(0) : concat(kept);
	}

	/** The last entry when the listing did not end with NUL. */
	end(): Uint8Array {
		const last = this.rest;
		this.rest = new Uint8Array(0);
		if (last.byteLength === 0 || !this.keep(last)) {
			return new Uint8Array(0);
		}
		return concat([last, new Uint8Array([NUL])]);
	}

	private keep(bytes: Uint8Array): boolean {
		const raw = decoder.decode(bytes);
		const rel = raw.startsWith("./") ? raw.slice(2) : raw;
		if (rel === "" || rel === ".") {
			return true;
		}
		const parent = parentOf(rel);
		let top = this.stack.at(-1);
		while (top && !(parent === top.path || parent.startsWith(`${top.path}/`))) {
			this.stack.pop();
			top = this.stack.at(-1);
		}
		const parentDecision =
			top && top.path === parent
				? top.decision
				: this.matcher.parentDecision(rel);
		const decision = this.matcher.step(rel, parentDecision);
		this.stack.push({ decision, path: rel });
		if (this.matcher.leavesOut(rel, decision)) {
			this.dropped += 1;
			return false;
		}
		return true;
	}
}

/** Pass the `find` listing through the exclude filter into `tar`'s stdin. */
export async function feedFiltered(
	source: ReadableStream<Uint8Array>,
	sink: FileSink,
	filter: ExcludeStreamFilter
): Promise<void> {
	try {
		for await (const chunk of source) {
			const kept = filter.push(chunk);
			if (kept.byteLength > 0) {
				await sink.write(kept);
				await sink.flush();
			}
		}
		const last = filter.end();
		if (last.byteLength > 0) {
			await sink.write(last);
		}
	} finally {
		await sink.end();
	}
}

/**
 * Entries of the pre-restore data (`aside`) that backups leave out and that
 * are missing from the restored data (`dataDir`), top-most first. A folder
 * that exists on both sides is looked into, so restored files always win.
 * Symlinks are never followed.
 */
export async function planKeepBack(
	aside: string,
	dataDir: string,
	matcher: BackupExcludeMatcher
): Promise<string[]> {
	const kept: string[] = [];
	if (matcher.empty) {
		return kept;
	}
	const visit = async (
		rel: string,
		isDir: boolean,
		parent: ExcludeDecision
	): Promise<void> => {
		const decision = matcher.step(rel, parent);
		if (matcher.leavesOut(rel, decision)) {
			const target = await lstat(join(dataDir, rel)).catch(() => null);
			if (!target) {
				kept.push(rel);
				return;
			}
			if (!(isDir && target.isDirectory())) {
				return;
			}
		}
		if (!isDir) {
			return;
		}
		const entries = await readdir(join(aside, rel), {
			withFileTypes: true,
		}).catch(() => []);
		for (const entry of entries) {
			await visit(`${rel}/${entry.name}`, entry.isDirectory(), decision);
		}
	};
	const top = await readdir(aside, { withFileTypes: true }).catch(() => []);
	for (const entry of top) {
		await visit(entry.name, entry.isDirectory(), "none");
	}
	return kept;
}
