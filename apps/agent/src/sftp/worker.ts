import type {
	HelperInit,
	HelperRequest,
	HelperResult,
	SftpAttrs,
	SftpDirEntry,
} from "./helper-types";

/**
 * The helper's body. Serialized with `Function.prototype.toString`, so it
 * must stay self-contained (globals and parameters only). Returns the
 * request handler.
 */
export function sftpWorker(
	fs: typeof import("node:fs"),
	path: typeof import("node:path"),
	init: HelperInit
): (request: HelperRequest) => HelperResult {
	const fail = (code: string, message: string): never => {
		throw Object.assign(new Error(message), { code });
	};
	const realRoot = fs.realpathSync(init.root);
	const handles = new Map<
		number,
		| { kind: "file"; fd: number }
		| { kind: "dir"; abs: string; names: string[]; pos: number }
	>();
	let nextHandle = 1;
	// Distinct flag bits: the sums below are bitwise ors.
	const c = fs.constants;
	const within = (child: string): boolean => {
		const rel = path.relative(realRoot, child);
		return !(
			rel === ".." ||
			rel.startsWith(`..${path.sep}`) ||
			path.isAbsolute(rel)
		);
	};
	const segmentsOf = (virtual: string): string[] => {
		if (typeof virtual !== "string" || virtual.includes("\0")) {
			fail("EINVAL", "Invalid path");
		}
		const out: string[] = [];
		for (const segment of virtual.split("/")) {
			if (segment === "" || segment === ".") {
				continue;
			}
			if (segment === "..") {
				out.pop();
				continue;
			}
			if (init.hide.some((marker) => segment.includes(marker))) {
				fail("ENOENT", "No such file");
			}
			out.push(segment);
		}
		return out;
	};
	const lexists = (file: string): boolean => {
		try {
			fs.lstatSync(file);
			return true;
		} catch {
			return false;
		}
	};
	/** Absolute host path of a virtual path; never outside the root. */
	const resolve = (virtual: string, followFinal: boolean): string => {
		const segments = segmentsOf(virtual);
		const follow = followFinal ? segments.length : segments.length - 1;
		let existing = Math.max(0, follow);
		while (
			existing > 0 &&
			!lexists(path.join(realRoot, ...segments.slice(0, existing)))
		) {
			existing -= 1;
		}
		let base = realRoot;
		if (existing > 0) {
			try {
				base = fs.realpathSync(
					path.join(realRoot, ...segments.slice(0, existing))
				);
			} catch {
				fail("EACCES", "Path traverses a broken symbolic link");
			}
		}
		const abs = path.join(base, ...segments.slice(existing));
		if (!(within(base) && within(abs))) {
			fail("EACCES", "Path leads outside the server files");
		}
		return abs;
	};
	const requireWrite = (): void => {
		if (!init.write) {
			fail("EACCES", "This session is read-only");
		}
	};
	const attrsOf = (st: import("node:fs").Stats): SftpAttrs => ({
		atime: Math.floor(st.atimeMs / 1000),
		gid: st.gid,
		mode: st.mode,
		mtime: Math.floor(st.mtimeMs / 1000),
		size: st.size,
		uid: st.uid,
	});
	const safeMode = (mode: number | null, fallback: number): number =>
		// biome-ignore lint/suspicious/noBitwiseOperators: permission bits (no setuid/setgid)
		mode === null ? fallback : mode & 0o1777;
	const addHandle = (entry: Parameters<typeof handles.set>[1]): number => {
		if (handles.size >= init.maxHandles) {
			fail("EMFILE", "Too many open files");
		}
		const id = nextHandle;
		nextHandle += 1;
		handles.set(id, entry);
		return id;
	};
	const fileHandle = (id: number): number => {
		const entry = handles.get(id);
		return entry?.kind === "file" ? entry.fd : fail("EBADF", "Invalid handle");
	};
	const openFlags = (flags: number): number => {
		// SFTP v3 pflags: READ 1, WRITE 2, APPEND 4, CREAT 8, TRUNC 16, EXCL 32.
		const read = flags % 2 === 1;
		const write = Math.floor(flags / 2) % 2 === 1;
		const append = Math.floor(flags / 4) % 2 === 1;
		const creat = Math.floor(flags / 8) % 2 === 1;
		const trunc = Math.floor(flags / 16) % 2 === 1;
		const excl = Math.floor(flags / 32) % 2 === 1;
		let access = c.O_RDONLY;
		if (write || append) {
			access = read ? c.O_RDWR : c.O_WRONLY;
		}
		return (
			access +
			(append ? c.O_APPEND : 0) +
			(creat ? c.O_CREAT : 0) +
			(trunc ? c.O_TRUNC : 0) +
			(excl ? c.O_EXCL : 0) +
			c.O_NOFOLLOW +
			c.O_NONBLOCK
		);
	};
	const open = (req: Extract<HelperRequest, { op: "open" }>): number => {
		// Any of WRITE/APPEND/CREAT/TRUNC/EXCL modifies the file system.
		if (req.flags >= 2) {
			requireWrite();
		}
		const abs = resolve(req.path, true);
		const fd = fs.openSync(
			abs,
			openFlags(req.flags),
			safeMode(req.mode, 0o644)
		);
		if (!fs.fstatSync(fd).isFile()) {
			fs.closeSync(fd);
			fail("EISDIR", "Not a regular file");
		}
		return addHandle({ fd, kind: "file" });
	};
	const read = (req: Extract<HelperRequest, { op: "read" }>) => {
		const fd = fileHandle(req.handle);
		const buffer = Buffer.alloc(Math.max(0, req.length));
		const bytes = fs.readSync(fd, buffer, 0, buffer.length, req.offset);
		return {
			data: bytes === 0 ? null : buffer.subarray(0, bytes).toString("base64"),
		};
	};
	const write = (req: Extract<HelperRequest, { op: "write" }>): null => {
		requireWrite();
		const fd = fileHandle(req.handle);
		const data = Buffer.from(req.data, "base64");
		let done = 0;
		while (done < data.length) {
			done += fs.writeSync(
				fd,
				data,
				done,
				data.length - done,
				req.offset + done
			);
		}
		return null;
	};
	const close = (id: number): null => {
		const entry = handles.get(id);
		if (!entry) {
			fail("EBADF", "Invalid handle");
		}
		handles.delete(id);
		if (entry?.kind === "file") {
			fs.closeSync(entry.fd);
		}
		return null;
	};
	const opendir = (virtual: string): number => {
		const abs = resolve(virtual, true);
		if (!fs.statSync(abs).isDirectory()) {
			fail("ENOTDIR", "Not a directory");
		}
		const names = fs
			.readdirSync(abs)
			.filter((name) => !init.hide.some((marker) => name.includes(marker)))
			.sort();
		return addHandle({ abs, kind: "dir", names, pos: 0 });
	};
	const readdir = (id: number) => {
		const entry = handles.get(id);
		if (entry?.kind !== "dir") {
			return fail("EBADF", "Invalid handle");
		}
		if (entry.pos >= entry.names.length) {
			return { entries: null };
		}
		const batch = entry.names.slice(entry.pos, entry.pos + init.readdirBatch);
		entry.pos += batch.length;
		const entries: SftpDirEntry[] = [];
		for (const filename of batch) {
			try {
				entries.push({
					attrs: attrsOf(fs.lstatSync(path.join(entry.abs, filename))),
					filename,
				});
			} catch {
				// Vanished between readdir and lstat.
			}
		}
		return { entries };
	};
	const notRoot = (abs: string): string =>
		abs === realRoot ? fail("EACCES", "The root cannot be changed") : abs;
	const remove = (virtual: string): null => {
		requireWrite();
		const abs = notRoot(resolve(virtual, false));
		if (fs.lstatSync(abs).isDirectory()) {
			fail("EISDIR", "Is a directory");
		}
		fs.unlinkSync(abs);
		return null;
	};
	const rename = (from: string, to: string): null => {
		requireWrite();
		const source = notRoot(resolve(from, false));
		const target = notRoot(resolve(to, false));
		fs.lstatSync(source);
		if (lexists(target)) {
			fail("EEXIST", "Target exists");
		}
		fs.renameSync(source, target);
		return null;
	};
	const handlers: {
		[K in HelperRequest["op"]]: (
			req: Extract<HelperRequest, { op: K }>
		) => HelperResult;
	} = {
		close: (req) => close(req.handle),
		fsetstat: (req) => {
			requireWrite();
			if (req.mode !== null) {
				fs.fchmodSync(fileHandle(req.handle), safeMode(req.mode, 0o644));
			}
			return null;
		},
		fstat: (req) => attrsOf(fs.fstatSync(fileHandle(req.handle))),
		lstat: (req) => attrsOf(fs.lstatSync(resolve(req.path, false))),
		mkdir: (req) => {
			requireWrite();
			fs.mkdirSync(notRoot(resolve(req.path, false)), {
				mode: safeMode(req.mode, 0o755),
			});
			return null;
		},
		open,
		opendir: (req) => opendir(req.path),
		read,
		readdir: (req) => readdir(req.handle),
		remove: (req) => remove(req.path),
		rename: (req) => rename(req.from, req.to),
		rmdir: (req) => {
			requireWrite();
			fs.rmdirSync(notRoot(resolve(req.path, false)));
			return null;
		},
		setstat: (req) => {
			requireWrite();
			if (req.mode !== null) {
				fs.chmodSync(
					notRoot(resolve(req.path, true)),
					safeMode(req.mode, 0o644)
				);
			}
			return null;
		},
		stat: (req) => attrsOf(fs.statSync(resolve(req.path, true))),
		write,
	};
	return (request) => {
		const handler = handlers[request.op] as
			| ((req: HelperRequest) => HelperResult)
			| undefined;
		return handler ? handler(request) : fail("ENOSYS", "Unknown operation");
	};
}
