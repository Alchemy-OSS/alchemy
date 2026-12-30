import type { FileEntry } from "@alchemy/shared/protocol";
import type { DescribeRules, FsOp, OwnedChunk, OwnedText } from "./owned-ops";
import type { FsWorkerSafeFs } from "./owned-worker-safe-fs";

/**
 * File manager reads of the file helper (see `fsWorker`): describe one
 * entry, list a directory, read a text file or a chunk.
 * Serialized with `Function.prototype.toString`, so it must stay
 * self-contained: no references to anything outside its parameters and
 * globals.
 */
export function fsWorkerRead(
	fs: typeof import("node:fs"),
	path: typeof import("node:path"),
	safeFs: FsWorkerSafeFs
) {
	const { agentFail, looksTextual, openRegular, readFully, within } = safeFs;
	/**
	 * Where a symlink ends, when that is a file or folder the file manager
	 * may show; null for a dead link, one out of the root or a hidden name.
	 */
	const linkTarget = (link: string, rules: DescribeRules) => {
		try {
			const real = fs.realpathSync(link);
			const hidden = path
				.relative(rules.root, real)
				.split(path.sep)
				.some((part) =>
					rules.hide.some((marker) => marker !== "" && part.includes(marker))
				);
			if (hidden || !within(real, rules.root)) {
				return null;
			}
			const st = fs.statSync(real);
			if (st.isDirectory()) {
				return { real, st, type: "directory" as const };
			}
			return st.isFile() ? { real, st, type: "file" as const } : null;
		} catch {
			return null;
		}
	};
	const describe = (
		abs: string,
		rel: string,
		rules: DescribeRules
	): FileEntry => {
		const own = fs.lstatSync(abs);
		const link = own.isSymbolicLink() ? linkTarget(abs, rules) : null;
		// Size, time and mode are those of what the link leads to: opening it
		// or changing its permissions reaches that file or folder.
		const st = link?.st ?? own;
		let type: FileEntry["type"] = "file";
		if (own.isSymbolicLink()) {
			type = "symlink";
		} else if (own.isDirectory()) {
			type = "directory";
		}
		const editable =
			st.isFile() &&
			st.size <= rules.text.maxBytes &&
			looksTextual(link?.real ?? abs, rules.text.sniffBytes);
		return {
			editable,
			...(link ? { linkTo: link.type } : {}),
			// biome-ignore lint/suspicious/noBitwiseOperators: file mode bits
			mode: (st.mode & 0o777).toString(8).padStart(3, "0"),
			modifiedAt: Math.round(st.mtimeMs),
			name: rel === "" ? "" : path.basename(rel),
			path: rel,
			size: st.isDirectory() ? 0 : st.size,
			type,
		};
	};
	const list = (op: Extract<FsOp, { op: "list" }>): FileEntry[] => {
		if (!fs.statSync(op.path).isDirectory()) {
			agentFail("invalid_path", "Path is not a directory");
		}
		const found = fs
			.readdirSync(op.path, { withFileTypes: true })
			.filter(({ name }) => !op.hide.some((marker) => name.includes(marker)));
		if (found.length > op.max) {
			// Which entries are left out must not depend on the disk's own order.
			found.sort((a, b) => {
				const folders = Number(b.isDirectory()) - Number(a.isDirectory());
				return folders === 0 ? Number(a.name > b.name) * 2 - 1 : folders;
			});
		}
		const entries: FileEntry[] = [];
		for (const { name } of found.slice(0, op.max)) {
			try {
				entries.push(
					describe(
						path.join(op.path, name),
						op.rel === "" ? name : `${op.rel}/${name}`,
						op
					)
				);
			} catch {
				// Vanished between readdir and lstat.
			}
		}
		return entries;
	};
	// Strict: replacement characters in place of invalid bytes would be
	// written back into the file by the next save.
	const decode = (bytes: Buffer): string => {
		try {
			return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
				bytes
			);
		} catch {
			return agentFail(
				"unsupported",
				"This file is not saved as UTF-8 text; download it to edit it"
			);
		}
	};
	const readText = (op: Extract<FsOp, { op: "readText" }>): OwnedText => {
		const file = openRegular(op.path);
		try {
			if (file.size > op.maxBytes) {
				agentFail(
					"too_large",
					`File is larger than ${Math.floor(op.maxBytes / 1024 / 1024)} MiB; download it instead`
				);
			}
			// Read one byte past the cap: a file growing after fstat is refused.
			const bytes = readFully(file.fd, op.maxBytes + 1, 0);
			if (bytes.length > op.maxBytes) {
				agentFail("too_large", "File grew past the text size limit");
			}
			return { content: decode(bytes), size: bytes.length };
		} finally {
			fs.closeSync(file.fd);
		}
	};
	const readChunk = (op: Extract<FsOp, { op: "readChunk" }>): OwnedChunk => {
		const file = openRegular(op.path);
		try {
			const want = Math.max(0, Math.min(op.length, file.size - op.offset));
			const bytes = readFully(file.fd, want, op.offset);
			return {
				bytesRead: bytes.length,
				data: bytes.toString("base64"),
				size: file.size,
			};
		} finally {
			fs.closeSync(file.fd);
		}
	};
	return { describe, list, readChunk, readText };
}
