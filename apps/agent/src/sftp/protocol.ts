import { posix } from "node:path";
import type { Attributes } from "ssh2";
import { HelperError } from "./helper";
import type { SftpDirEntry } from "./helper-types";

/** SFTP v3 status codes. */
export const STATUS = {
	EOF: 1,
	FAILURE: 4,
	NO_SUCH_FILE: 2,
	OK: 0,
	OP_UNSUPPORTED: 8,
	PERMISSION_DENIED: 3,
} as const;
const MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
];
const SIX_MONTHS_MS = 182 * 24 * 60 * 60 * 1000;
const FILE_TYPE_MASK = 0o17_0000;
const TYPE_DIR = 0o04_0000;
const TYPE_LINK = 0o12_0000;

/** Lexical SFTP path normalization, clamped at "/". */
export function normalizeSftpPath(path: string): string {
	const normalized = posix.normalize(`/${path}`);
	const parts: string[] = [];
	for (const segment of normalized.split("/")) {
		if (segment === "..") {
			parts.pop();
		} else if (segment !== "" && segment !== ".") {
			parts.push(segment);
		}
	}
	return `/${parts.join("/")}`;
}

function permissionString(mode: number): string {
	const chars = "rwxrwxrwx";
	let out = "";
	for (let bit = 0; bit < 9; bit += 1) {
		// biome-ignore lint/suspicious/noBitwiseOperators: permission bits
		out += mode & (0o400 >> bit) ? chars[bit] : "-";
	}
	return out;
}

/** `ls -l` style long name (SFTP v3 READDIR). */
export function longName(entry: SftpDirEntry, now = Date.now()): string {
	const { attrs } = entry;
	// biome-ignore lint/suspicious/noBitwiseOperators: file type bits
	const type = attrs.mode & FILE_TYPE_MASK;
	let kind = "-";
	if (type === TYPE_DIR) {
		kind = "d";
	} else if (type === TYPE_LINK) {
		kind = "l";
	}
	const date = new Date(attrs.mtime * 1000);
	const day = String(date.getUTCDate()).padStart(2, " ");
	const recent = Math.abs(now - date.getTime()) < SIX_MONTHS_MS;
	const clock = recent
		? `${String(date.getUTCHours()).padStart(2, "0")}:${String(date.getUTCMinutes()).padStart(2, "0")}`
		: ` ${date.getUTCFullYear()}`;
	return `${kind}${permissionString(attrs.mode)} 1 ${attrs.uid} ${attrs.gid} ${String(attrs.size).padStart(8, " ")} ${MONTHS[date.getUTCMonth()]} ${day} ${clock} ${entry.filename}`;
}

/** Client-facing text of an fs failure, by errno code (never a host path). */
const SYSTEM_ERROR_TEXT: Readonly<Record<string, string>> = {
	EACCES: "Permission denied",
	EEXIST: "File exists",
	EISDIR: "Is a directory",
	ENOENT: "No such file",
	ENOSPC: "The server disk is full",
	ENOTDIR: "Not a directory",
	ENOTEMPTY: "Directory not empty",
	EPERM: "Operation not permitted",
	EROFS: "Read-only file system",
};

/**
 * Status message sent to the SFTP client. The helper's own failures carry
 * fixed, path-free texts; Node fs errors ("ENOENT: no such file or
 * directory, open '/mnt/gamevol/data/…'") would reveal the host path, so
 * they are replaced by a generic text for their code.
 */
export function sftpErrorText(error: unknown): string {
	if (!(error instanceof HelperError)) {
		return "Failure";
	}
	const isSystemError =
		error.message.startsWith(`${error.code}:`) || error.message.includes("/");
	if (!isSystemError) {
		return error.message;
	}
	return SYSTEM_ERROR_TEXT[error.code] ?? "Failure";
}

export function statusFor(error: unknown): number {
	const code = error instanceof HelperError ? error.code : "";
	if (code === "ENOENT" || code === "ENOTDIR") {
		return STATUS.NO_SUCH_FILE;
	}
	if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
		return STATUS.PERMISSION_DENIED;
	}
	if (code === "ENOSYS") {
		return STATUS.OP_UNSUPPORTED;
	}
	return STATUS.FAILURE;
}

export function handleBuffer(id: number): Buffer {
	const buffer = Buffer.alloc(4);
	buffer.writeUInt32BE(id);
	return buffer;
}

export function handleId(buffer: Buffer): number {
	return buffer.length === 4 ? buffer.readUInt32BE(0) : 0;
}

export function modeOf(attrs: Attributes | undefined): number | null {
	return typeof attrs?.mode === "number" ? attrs.mode : null;
}
