export interface HelperInit {
	gid: number | null;
	hide: string[];
	maxHandles: number;
	readdirBatch: number;
	root: string;
	uid: number | null;
	write: boolean;
}

export interface SftpAttrs {
	atime: number;
	gid: number;
	mode: number;
	mtime: number;
	size: number;
	uid: number;
}

export interface SftpDirEntry {
	attrs: SftpAttrs;
	filename: string;
}

/** Requests understood by the helper (`id` is added by the client). */
export type HelperRequest =
	| { op: "open"; path: string; flags: number; mode: number | null }
	| { op: "read"; handle: number; offset: number; length: number }
	| { op: "write"; handle: number; offset: number; data: string }
	| { op: "fstat"; handle: number }
	| { op: "fsetstat"; handle: number; mode: number | null }
	| { op: "close"; handle: number }
	| { op: "opendir"; path: string }
	| { op: "readdir"; handle: number }
	| { op: "stat"; path: string }
	| { op: "lstat"; path: string }
	| { op: "setstat"; path: string; mode: number | null }
	| { op: "remove"; path: string }
	| { op: "rmdir"; path: string }
	| { op: "mkdir"; path: string; mode: number | null }
	| { op: "rename"; from: string; to: string };

/** Results: a handle, attrs, data (base64; null = EOF), entries (null = EOF) or null. */
export type HelperResult =
	| number
	| SftpAttrs
	| { data: string | null }
	| { entries: SftpDirEntry[] | null }
	| null;
