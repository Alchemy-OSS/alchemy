import type { FsOp, OwnedCrashReport } from "./owned-ops";
import type { FsWorkerSafeFs } from "./owned-worker-safe-fs";

/**
 * Crash report lookup of the file helper (see `fsWorker`): the newest fresh
 * report file in the game's crash folders and the head of its text.
 * Serialized with `Function.prototype.toString`, so it must stay
 * self-contained: no references to anything outside its parameters and
 * globals.
 */
export function fsWorkerCrash(
	fs: typeof import("node:fs"),
	path: typeof import("node:path"),
	safeFs: FsWorkerSafeFs
) {
	const {
		fdWithin,
		lstatOrNull,
		readdirOrEmpty,
		readFlags,
		readFully,
		within,
	} = safeFs;
	interface CrashCandidate {
		mtimeMs: number;
		rel: string;
	}
	/** Fresh regular files named like `pattern` in one real (not symlinked) dir. */
	const crashCandidates = (
		op: Extract<FsOp, { op: "crashReport" }>,
		dirRel: string,
		pattern: RegExp
	): CrashCandidate[] => {
		const abs = dirRel === "." ? op.root : path.join(op.root, dirRel);
		if (!(lstatOrNull(abs)?.isDirectory() && within(abs, op.root))) {
			return [];
		}
		const found: CrashCandidate[] = [];
		for (const name of readdirOrEmpty(abs).filter((n) => pattern.test(n))) {
			const st = lstatOrNull(path.join(abs, name));
			if (st?.isFile() && st.mtimeMs >= op.notBefore) {
				found.push({
					mtimeMs: st.mtimeMs,
					rel: dirRel === "." ? name : `${dirRel}/${name}`,
				});
			}
		}
		return found;
	};
	const readCrashFile = (
		op: Extract<FsOp, { op: "crashReport" }>,
		rel: string
	): OwnedCrashReport | null => {
		let fd: number | null = null;
		try {
			fd = fs.openSync(
				path.join(op.root, rel),
				readFlags + fs.constants.O_NOFOLLOW
			);
			if (!(fs.fstatSync(fd).isFile() && fdWithin(fd, op.root))) {
				return null;
			}
			const bytes = readFully(fd, op.maxBytes + 1, 0);
			// `stream` drops a multi-byte character cut at the cap.
			const excerpt = new TextDecoder().decode(bytes.subarray(0, op.maxBytes), {
				stream: true,
			});
			return { excerpt, path: rel, truncated: bytes.length > op.maxBytes };
		} catch {
			return null;
		} finally {
			if (fd !== null) {
				fs.closeSync(fd);
			}
		}
	};
	const crashReport = (
		op: Extract<FsOp, { op: "crashReport" }>
	): OwnedCrashReport | null => {
		const pattern = new RegExp(op.pattern, op.flags);
		const [newest] = op.dirs
			.flatMap((dirRel) => crashCandidates(op, dirRel, pattern))
			.sort((a, b) => b.mtimeMs - a.mtimeMs);
		return newest ? readCrashFile(op, newest.rel) : null;
	};
	return { crashReport };
}
