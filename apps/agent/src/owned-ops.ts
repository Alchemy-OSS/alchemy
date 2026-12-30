import type { FileEntry } from "@alchemy/shared/protocol";
import type { Owner } from "./owner";

/**
 * File operations on the game data directory (mutations and, since v3 H3,
 * reads) run in a short-lived helper process that drops to the game's file
 * owner (uid/gid) before it touches anything. The game process (and any plugin/mod code inside its
 * container) runs as that same uid and can swap a directory for a symlink
 * between our realpath() check and the syscall; with the uid drop such a race
 * can only reach what the container's uid can already reach. Without the drop
 * (agent not root, or no owner configured) the helper runs with the agent's
 * own credentials, so the code path is identical everywhere.
 */
export type FsOp =
	| { op: "mkdirp"; path: string }
	/** Create one directory (exclusive), with the given mode. */
	| { op: "mkdir"; path: string; mode: number }
	/**
	 * Write base64 `data` to a new `temp` file, set `mode`, rename over
	 * `path`; with `createOnly` an existing `path` fails with EEXIST.
	 */
	| {
			op: "write";
			createOnly?: boolean;
			path: string;
			temp: string;
			data: string;
			mode: number | null;
	  }
	| { op: "rename"; from: string; to: string }
	/**
	 * Copy into `temp` (next to `to`), then give it its name: a copy that
	 * fails leaves nothing behind, and an existing file is never replaced.
	 */
	| { op: "copy"; from: string; temp: string; to: string }
	/** Bytes of all files at or below `path`. Never follows symlinks. */
	| { op: "treeBytes"; path: string }
	| { op: "remove"; path: string }
	| { op: "chmod"; path: string; mode: number }
	/** Create a new file (exclusive) of `size` bytes; returns its identity. */
	| { op: "create"; path: string; size: number }
	/**
	 * Remove escaping symlinks / special files and setuid bits; returns the
	 * skip count. Entries whose name holds a `hide` fragment are removed too,
	 * and with `noLinks` every symlink is.
	 */
	| {
			op: "sanitize";
			dir: string;
			jail: string;
			hide?: string[];
			noLinks?: boolean;
	  }
	/**
	 * Move every entry of `from` into `to`, merging directories; returns the
	 * skip count. Entries whose name holds a `hide` fragment are left out,
	 * and an existing entry of `to` that holds one is never replaced.
	 */
	| { op: "merge"; from: string; to: string; hide?: string[] }
	/**
	 * True when `path` is a real directory (not a symlink) with an entry
	 * whose name holds a `hide` fragment anywhere below it. Never follows
	 * symlinks.
	 */
	| { op: "holdsHidden"; path: string; hide: string[] }
	/** Read a whole regular file as UTF-8 (refused above `maxBytes` or when it is not UTF-8). */
	| { op: "readText"; path: string; maxBytes: number }
	/** Read up to `length` bytes of a regular file at `offset` (base64). */
	| { op: "readChunk"; path: string; offset: number; length: number }
	/**
	 * Describe one entry (lstat: a symlink is reported as such, with
	 * `linkTo` when it leads to a file or folder inside `root` whose path
	 * holds no `hide` fragment).
	 */
	| ({ op: "stat"; path: string; rel: string } & DescribeRules)
	/**
	 * Describe the entries of a directory, skipping names containing `hide`.
	 * Above `max` entries: folders first, then the first names.
	 */
	| {
			op: "list";
			path: string;
			rel: string;
			hide: string[];
			max: number;
			root: string;
			text: TextSniff;
	  }
	/**
	 * v4 F8: describe the world candidates in `dir` (real subdirectories,
	 * never symlinks) and read `properties` (server.properties) if present.
	 */
	| {
			op: "worldScan";
			dir: string;
			properties: string;
			maxLevelBytes: number;
			max: number;
	  }
	/**
	 * v4 F8: directories below `dir` (relative, "" = `dir`) holding a regular
	 * `level.dat`, breadth first, shallowest depth only, without following
	 * symlinks.
	 */
	| { op: "findLevelRoots"; dir: string; maxDepth: number }
	/**
	 * v7 P1: the newest regular file named like `pattern` in one of `dirs`
	 * (relative to `root`, `.` = the root; a symlinked dir is skipped)
	 * modified at or after `notBefore`; up to `maxBytes` from its head.
	 */
	| {
			op: "crashReport";
			root: string;
			dirs: string[];
			/** RegExp source and flags (without `g`/`y`). */
			pattern: string;
			flags: string;
			notBefore: number;
			maxBytes: number;
	  }
	/**
	 * v7 P7: walk `dir` breadth first without following symlinks and list
	 * its regular files (sorted per directory). Directories named in
	 * `skipDirs` are not entered, names containing `hide` are ignored. Stops
	 * after `maxEntries` entries or at `deadline` (epoch ms).
	 */
	| {
			op: "searchWalk";
			dir: string;
			rel: string;
			skipDirs: string[];
			hide: string[];
			maxEntries: number;
			deadline: number;
	  }
	/**
	 * v7 P7: literal line search in `files` (regular files only, never
	 * through a symlink, and only when the opened file really lies inside
	 * `root`), skipping files over `maxFileBytes` and files with a NUL in
	 * the first `sniffBytes`. Stops at `maxMatches` or `deadline`.
	 */
	| {
			op: "searchGrep";
			root: string;
			files: string[];
			needle: string;
			caseSensitive: boolean;
			maxFileBytes: number;
			sniffBytes: number;
			maxMatchesPerFile: number;
			maxMatches: number;
			deadline: number;
			windowChars: number;
	  };

/** How {@link FileEntry.editable} is decided: size cap and NUL sniff length. */
export interface TextSniff {
	maxBytes: number;
	sniffBytes: number;
}

/** What describing an entry needs besides its path. */
export interface DescribeRules {
	hide: string[];
	/** Real path of the data root: links out of it get no `linkTo`. */
	root: string;
	text: TextSniff;
}

export interface FileIdentity {
	dev: string;
	ino: string;
}

export interface OwnedText {
	content: string;
	size: number;
}

export interface OwnedChunk {
	bytesRead: number;
	/** base64 */
	data: string;
	size: number;
}

/** One directory seen by `worldScan`. */
export interface WorldDirScan {
	/** `DIM1` (the End) inside the directory. */
	hasDimEnd: boolean;
	/** `DIM-1` (the Nether) inside the directory. */
	hasDimNether: boolean;
	/** `level.dat`: mtime and (when small enough) its bytes, base64. */
	levelDat: { data: string | null; mtimeMs: number } | null;
	name: string;
}

export interface WorldScan {
	dirs: WorldDirScan[];
	/** server.properties text; null when missing or not a regular file. */
	properties: string | null;
}

/** Result of the `crashReport` op (path relative to the root). */
export interface OwnedCrashReport {
	excerpt: string;
	path: string;
	truncated: boolean;
}

/** One regular file seen by `searchWalk`. */
export interface SearchWalkFile {
	name: string;
	/** Relative to the data root ("" never: always a file below it). */
	rel: string;
	/** Entries visited up to and including this one. */
	seen: number;
	size: number;
}

export interface SearchWalk {
	files: SearchWalkFile[];
	scanned: number;
	/** Stopped at the entry limit or the deadline. */
	truncated: boolean;
}

/** One matching line found by `searchGrep`. */
export interface SearchGrepHit {
	/** Index into the op's `files`. */
	file: number;
	/** 1-based line number. */
	line: number;
	/** The line, or a window of `windowChars` around the hit of a longer line. */
	text: string;
}

export interface SearchGrep {
	hits: SearchGrepHit[];
	/** Stopped before every file was searched (deadline or `maxMatches`). */
	truncated: boolean;
}

export type FsOpResult =
	| null
	| boolean
	| OwnedCrashReport
	| SearchWalk
	| SearchGrep
	| number
	| string[]
	| FileIdentity
	| OwnedText
	| OwnedChunk
	| FileEntry
	| FileEntry[]
	| WorldScan;

/** Something that runs file operations as the data owner (the FileManager). */
export interface OwnerScope {
	owner: () => Owner | null;
	readonly root: string;
	runOps: (ops: FsOp[]) => Promise<FsOpResult[]>;
}
