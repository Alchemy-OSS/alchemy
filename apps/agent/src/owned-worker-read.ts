import type { FileEntry } from "@alchemy/shared/protocol";
import type { FsOp, OwnedChunk, OwnedText, TextSniff } from "./owned-ops";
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
	const { agentFail, looksTextual, openRegular, readFully } = safeFs;
	const describe = (abs: string, rel: string, text: TextSniff): FileEntry => {
		const st = fs.lstatSync(abs);
		let type: FileEntry["type"] = "file";
		if (st.isSymbolicLink()) {
			type = "symlink";
		} else if (st.isDirectory()) {
			type = "directory";
		}
		const editable =
			type === "file" &&
			st.isFile() &&
			st.size <= text.maxBytes &&
			looksTextual(abs, text.sniffBytes);
		return {
			editable,
			// biome-ignore lint/suspicious/noBitwiseOperators: file mode bits
			mode: (st.mode & 0o777).toString(8).padStart(3, "0"),
			modifiedAt: Math.round(st.mtimeMs),
			name: rel === "" ? "" : path.basename(rel),
			path: rel,
			size: type === "directory" ? 0 : st.size,
			type,
		};
	};
	const list = (op: Extract<FsOp, { op: "list" }>): FileEntry[] => {
		if (!fs.statSync(op.path).isDirectory()) {
			agentFail("invalid_path", "Path is not a directory");
		}
		const names = fs
			.readdirSync(op.path)
			.filter((name) => !op.hide.some((marker) => name.includes(marker)))
			.slice(0, op.max);
		const entries: FileEntry[] = [];
		for (const name of names) {
			try {
				entries.push(
					describe(
						path.join(op.path, name),
						op.rel === "" ? name : `${op.rel}/${name}`,
						op.text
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
