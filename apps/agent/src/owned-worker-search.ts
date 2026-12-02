import type {
	FsOp,
	SearchGrep,
	SearchGrepHit,
	SearchWalk,
	SearchWalkFile,
} from "./owned-ops";
import type { FsWorkerSafeFs } from "./owned-worker-safe-fs";

/**
 * File search of the file helper (see `fsWorker`): the walk that lists the
 * regular files of a tree and the line search in them.
 * Serialized with `Function.prototype.toString`, so it must stay
 * self-contained: no references to anything outside its parameters and
 * globals.
 */
export function fsWorkerSearch(
	fs: typeof import("node:fs"),
	path: typeof import("node:path"),
	safeFs: FsWorkerSafeFs
) {
	const { agentFail, fdWithin, lstatOrNull, readFlags, readFully } = safeFs;
	interface WalkDir {
		abs: string;
		rel: string;
	}
	interface WalkState {
		files: SearchWalkFile[];
		next: WalkDir[];
		scanned: number;
	}
	/**
	 * Sorted entries of a directory; empty when unreadable for the game uid,
	 * or when the path no longer resolves inside `root` (an intermediate
	 * directory swapped for a symlink mid-walk). The listing is read through
	 * the checked fd so a later swap cannot redirect it.
	 */
	const direntsOrEmpty = (
		dir: string,
		root: string
	): import("node:fs").Dirent[] => {
		let fd: number | null = null;
		try {
			fd = fs.openSync(
				dir,
				readFlags + fs.constants.O_DIRECTORY + fs.constants.O_NOFOLLOW
			);
			if (!fdWithin(fd, root)) {
				return [];
			}
			const viaFd = `/proc/self/fd/${fd}`;
			return fs
				.readdirSync(fs.existsSync(viaFd) ? viaFd : dir, {
					withFileTypes: true,
				})
				.sort((a, b) => (a.name < b.name ? -1 : 1));
		} catch {
			return [];
		} finally {
			if (fd !== null) {
				fs.closeSync(fd);
			}
		}
	};
	/** Record one entry. Dirent types are lstat types: symlinks are never entered. */
	const walkEntry = (
		op: Extract<FsOp, { op: "searchWalk" }>,
		dir: WalkDir,
		entry: import("node:fs").Dirent,
		state: WalkState
	): void => {
		const { name } = entry;
		if (op.hide.some((marker) => name.includes(marker))) {
			return;
		}
		const abs = path.join(dir.abs, name);
		const rel = dir.rel === "" ? name : `${dir.rel}/${name}`;
		if (entry.isDirectory()) {
			if (!op.skipDirs.includes(name)) {
				state.next.push({ abs, rel });
			}
			return;
		}
		const st = entry.isFile() ? lstatOrNull(abs) : null;
		if (st?.isFile()) {
			state.files.push({ name, rel, seen: state.scanned, size: st.size });
		}
	};
	const searchWalk = (op: Extract<FsOp, { op: "searchWalk" }>): SearchWalk => {
		if (!fs.statSync(op.dir).isDirectory()) {
			agentFail("invalid_path", "Path is not a directory");
		}
		const state: WalkState = { files: [], next: [], scanned: 0 };
		let queue: WalkDir[] = [{ abs: op.dir, rel: op.rel }];
		while (queue.length > 0) {
			state.next = [];
			for (const dir of queue) {
				for (const entry of direntsOrEmpty(dir.abs, op.dir)) {
					if (state.scanned >= op.maxEntries || Date.now() >= op.deadline) {
						return {
							files: state.files,
							scanned: state.scanned,
							truncated: true,
						};
					}
					state.scanned += 1;
					walkEntry(op, dir, entry, state);
				}
			}
			queue = state.next;
		}
		return { files: state.files, scanned: state.scanned, truncated: false };
	};
	const grepChunkBytes = 64 * 1024;
	/** The line, or `windowChars` around the hit `at` of a longer line. */
	const hitWindow = (line: string, at: number, windowChars: number) => {
		if (line.length <= windowChars) {
			return line;
		}
		const start = Math.max(
			0,
			Math.min(at - Math.floor(windowChars / 2), line.length - windowChars)
		);
		return line.slice(start, start + windowChars);
	};
	interface GrepFileState {
		hits: { line: number; text: string }[];
		limit: number;
		lineNo: number;
		needle: string;
	}
	const grepLine = (
		op: Extract<FsOp, { op: "searchGrep" }>,
		state: GrepFileState,
		raw: string
	): void => {
		state.lineNo += 1;
		const text = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
		const at = (op.caseSensitive ? text : text.toLowerCase()).indexOf(
			state.needle
		);
		if (at >= 0 && state.hits.length < state.limit) {
			state.hits.push({
				line: state.lineNo,
				text: hitWindow(text, at, op.windowChars),
			});
		}
	};
	/** Stream an open regular file line by line; null when it looks binary. */
	const grepOpenFile = (
		fd: number,
		op: Extract<FsOp, { op: "searchGrep" }>,
		state: GrepFileState
	): GrepFileState["hits"] | null => {
		const decoder = new TextDecoder();
		let pending = "";
		let offset = 0;
		while (offset < op.maxFileBytes && state.hits.length < state.limit) {
			const chunk = readFully(
				fd,
				Math.min(grepChunkBytes, op.maxFileBytes - offset),
				offset
			);
			if (chunk.length === 0) {
				break;
			}
			if (offset === 0 && chunk.subarray(0, op.sniffBytes).includes(0)) {
				return null;
			}
			offset += chunk.length;
			const lines = (pending + decoder.decode(chunk, { stream: true })).split(
				"\n"
			);
			pending = lines.pop() ?? "";
			for (const line of lines) {
				grepLine(op, state, line);
			}
			if (Date.now() >= op.deadline) {
				return state.hits;
			}
		}
		pending += decoder.decode();
		if (pending !== "") {
			grepLine(op, state, pending);
		}
		return state.hits;
	};
	/** Matching lines of one file; null when skipped (binary, too large, not a file). */
	const grepFile = (
		file: string,
		op: Extract<FsOp, { op: "searchGrep" }>,
		limit: number
	): GrepFileState["hits"] | null => {
		let fd: number | null = null;
		try {
			fd = fs.openSync(file, readFlags + fs.constants.O_NOFOLLOW);
			const st = fs.fstatSync(fd);
			// O_NOFOLLOW guards only the last component: an intermediate
			// directory swapped for a symlink since the walk must not let the
			// read escape the root.
			if (
				!(st.isFile() && fdWithin(fd, op.root)) ||
				st.size > op.maxFileBytes
			) {
				return null;
			}
			return grepOpenFile(fd, op, {
				hits: [],
				limit,
				lineNo: 0,
				needle: op.caseSensitive ? op.needle : op.needle.toLowerCase(),
			});
		} catch {
			return null;
		} finally {
			if (fd !== null) {
				fs.closeSync(fd);
			}
		}
	};
	const searchGrep = (op: Extract<FsOp, { op: "searchGrep" }>): SearchGrep => {
		const hits: SearchGrepHit[] = [];
		for (let index = 0; index < op.files.length; index += 1) {
			const left = op.maxMatches - hits.length;
			if (left <= 0 || Date.now() >= op.deadline) {
				return { hits, truncated: true };
			}
			const found = grepFile(
				op.files[index] as string,
				op,
				Math.min(op.maxMatchesPerFile, left)
			);
			for (const hit of found ?? []) {
				hits.push({ file: index, line: hit.line, text: hit.text });
			}
		}
		return { hits, truncated: false };
	};
	return { searchGrep, searchWalk };
}
