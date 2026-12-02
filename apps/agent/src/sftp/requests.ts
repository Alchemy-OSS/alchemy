import type { Attributes, FileEntry, SFTPWrapper } from "ssh2";
import { createLogger } from "../log";
import { SFTP_READ_MAX_BYTES, type SftpFsHelper } from "./helper";
import type {
	HelperRequest,
	HelperResult,
	SftpAttrs,
	SftpDirEntry,
} from "./helper-types";
import {
	handleBuffer,
	handleId,
	longName,
	modeOf,
	normalizeSftpPath,
	STATUS,
	sftpErrorText,
	statusFor,
} from "./protocol";

const log = createLogger("sftp");

/**
 * Answer the SFTP requests of one authenticated session. Every file
 * operation runs in the connection's helper; read-only sessions are refused
 * mutations here as well as in the helper.
 */
export function serveSftpRequests(
	sftp: SFTPWrapper,
	session: { readonly write: boolean },
	helperFor: () => Promise<SftpFsHelper>,
	diskFull: () => boolean
): void {
	const run = <T extends HelperResult>(
		reqId: number,
		request: HelperRequest,
		onResult: (result: T) => void,
		mutation = false
	) => {
		if (mutation && !session.write) {
			sftp.status(reqId, STATUS.PERMISSION_DENIED, "Read-only session");
			return;
		}
		if (mutation && diskFull()) {
			sftp.status(reqId, STATUS.FAILURE, "The server disk is full");
			return;
		}
		helperFor()
			.then((helper) => helper.call<T>(request))
			.then(onResult, (error: unknown) => {
				sftp.status(reqId, statusFor(error), sftpErrorText(error));
			})
			.catch((error) => log.debug("SFTP reply failed", error));
	};
	const ok = (reqId: number) => () => sftp.status(reqId, STATUS.OK);
	const attrs = (reqId: number) => (result: SftpAttrs) =>
		sftp.attrs(reqId, result);
	sftp.on("OPEN", (reqId, filename, flags, openAttrs) => {
		run<number>(
			reqId,
			{ flags, mode: modeOf(openAttrs), op: "open", path: filename },
			(id) => sftp.handle(reqId, handleBuffer(id)),
			flags >= 2
		);
	});
	sftp.on("READ", (reqId, handle, offset, length) => {
		run<{ data: string | null }>(
			reqId,
			{
				handle: handleId(handle),
				length: Math.min(length, SFTP_READ_MAX_BYTES),
				offset,
				op: "read",
			},
			({ data }) =>
				data === null
					? sftp.status(reqId, STATUS.EOF)
					: sftp.data(reqId, Buffer.from(data, "base64"))
		);
	});
	sftp.on("WRITE", (reqId, handle, offset, data) => {
		run(
			reqId,
			{
				data: data.toString("base64"),
				handle: handleId(handle),
				offset,
				op: "write",
			},
			ok(reqId),
			true
		);
	});
	sftp.on("FSTAT", (reqId, handle) => {
		run(reqId, { handle: handleId(handle), op: "fstat" }, attrs(reqId));
	});
	sftp.on("FSETSTAT", (reqId, handle, setAttrs) => {
		run(
			reqId,
			{ handle: handleId(handle), mode: modeOf(setAttrs), op: "fsetstat" },
			ok(reqId),
			true
		);
	});
	sftp.on("CLOSE", (reqId, handle) => {
		run(reqId, { handle: handleId(handle), op: "close" }, ok(reqId));
	});
	sftp.on("OPENDIR", (reqId, path) => {
		run<number>(reqId, { op: "opendir", path }, (id) =>
			sftp.handle(reqId, handleBuffer(id))
		);
	});
	sftp.on("READDIR", (reqId, handle) => {
		run<{ entries: SftpDirEntry[] | null }>(
			reqId,
			{ handle: handleId(handle), op: "readdir" },
			({ entries }) =>
				entries === null
					? sftp.status(reqId, STATUS.EOF)
					: sftp.name(
							reqId,
							entries.map(
								(entry): FileEntry => ({
									attrs: entry.attrs,
									filename: entry.filename,
									longname: longName(entry),
								})
							)
						)
		);
	});
	sftp.on("STAT", (reqId, path) => {
		run(reqId, { op: "stat", path }, attrs(reqId));
	});
	sftp.on("LSTAT", (reqId, path) => {
		run(reqId, { op: "lstat", path }, attrs(reqId));
	});
	sftp.on("SETSTAT", (reqId, path, setAttrs) => {
		run(
			reqId,
			{ mode: modeOf(setAttrs), op: "setstat", path },
			ok(reqId),
			true
		);
	});
	sftp.on("REMOVE", (reqId, path) => {
		run(reqId, { op: "remove", path }, ok(reqId), true);
	});
	sftp.on("RMDIR", (reqId, path) => {
		run(reqId, { op: "rmdir", path }, ok(reqId), true);
	});
	sftp.on("MKDIR", (reqId, path, mkdirAttrs) => {
		run(
			reqId,
			{ mode: modeOf(mkdirAttrs), op: "mkdir", path },
			ok(reqId),
			true
		);
	});
	sftp.on("RENAME", (reqId, from, to) => {
		run(reqId, { from, op: "rename", to }, ok(reqId), true);
	});
	sftp.on("REALPATH", (reqId, path) => {
		const filename = normalizeSftpPath(path);
		sftp.name(reqId, [
			{ attrs: {} as Attributes, filename, longname: filename },
		]);
	});
	sftp.on("SYMLINK", (reqId) => {
		sftp.status(
			reqId,
			STATUS.PERMISSION_DENIED,
			"Symbolic links cannot be created"
		);
	});
}
