/**
 * The guarded file access every op family of the file helper builds on (see
 * `fsWorker`): reads that never follow a final symlink or block on a FIFO,
 * the inside-the-root checks, and lookups that answer null or empty instead
 * of throwing.
 * Serialized with `Function.prototype.toString`, so it must stay
 * self-contained: no references to anything outside its parameters and
 * globals.
 */
export function fsWorkerSafeFs(
	fs: typeof import("node:fs"),
	path: typeof import("node:path")
) {
	/** An error the parent turns into `AgentError(code, message)`. */
	const agentFail = (code: string, message: string): never => {
		throw Object.assign(new Error(message), { code: `agent:${code}` });
	};
	// Distinct flag bits, so the sum is the bitwise or. O_NONBLOCK keeps a
	// FIFO swapped in for a file from blocking the open.
	const readFlags = fs.constants.O_RDONLY + fs.constants.O_NONBLOCK;
	const openRegular = (file: string): { fd: number; size: number } => {
		const fd = fs.openSync(file, readFlags);
		const st = fs.fstatSync(fd);
		if (!st.isFile()) {
			fs.closeSync(fd);
			agentFail("invalid_path", "Path is not a regular file");
		}
		return { fd, size: st.size };
	};
	const readFully = (fd: number, length: number, position: number) => {
		const buffer = Buffer.alloc(length);
		let done = 0;
		while (done < length) {
			const n = fs.readSync(fd, buffer, done, length - done, position + done);
			if (n === 0) {
				break;
			}
			done += n;
		}
		return buffer.subarray(0, done);
	};
	const looksTextual = (file: string, sniffBytes: number): boolean => {
		let fd: number | null = null;
		try {
			fd = fs.openSync(file, readFlags + fs.constants.O_NOFOLLOW);
			return !readFully(fd, sniffBytes, 0).includes(0);
		} catch {
			return false;
		} finally {
			if (fd !== null) {
				fs.closeSync(fd);
			}
		}
	};
	const within = (child: string, parent: string): boolean => {
		const rel = path.relative(parent, child);
		return !(
			rel === ".." ||
			rel.startsWith(`..${path.sep}`) ||
			path.isAbsolute(rel)
		);
	};
	const lstatOrNull = (file: string) => {
		try {
			return fs.lstatSync(file);
		} catch {
			return null;
		}
	};
	const readSmall = (file: string, maxBytes: number): Buffer | null => {
		let fd: number | null = null;
		try {
			fd = fs.openSync(file, readFlags + fs.constants.O_NOFOLLOW);
			const st = fs.fstatSync(fd);
			return st.isFile() && st.size <= maxBytes
				? readFully(fd, st.size, 0)
				: null;
		} catch {
			return null;
		} finally {
			if (fd !== null) {
				fs.closeSync(fd);
			}
		}
	};
	const readdirOrEmpty = (dir: string): string[] => {
		try {
			return fs.readdirSync(dir);
		} catch {
			return [];
		}
	};
	const isDir = (file: string): boolean =>
		lstatOrNull(file)?.isDirectory() ?? false;
	/** The fd's real path stays inside `root` (Linux /proc; skipped elsewhere). */
	const fdWithin = (fd: number, root: string): boolean => {
		let target: string;
		try {
			target = fs.readlinkSync(`/proc/self/fd/${fd}`);
		} catch {
			return true;
		}
		return within(target, root);
	};
	return {
		agentFail,
		fdWithin,
		isDir,
		looksTextual,
		lstatOrNull,
		openRegular,
		readdirOrEmpty,
		readFlags,
		readFully,
		readSmall,
		within,
	};
}

export type FsWorkerSafeFs = ReturnType<typeof fsWorkerSafeFs>;
