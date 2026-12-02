/**
 * Public file store: where customer files that the platform serves to the
 * public are kept (community sites; FastDL will use the same base).
 *
 * A store is always bound to one tenant prefix (`sites/<serverId>`). Every
 * path a caller passes is checked by `publicPathSegments` and joined under
 * that prefix, so a store can never read, write, list or delete anything
 * of another tenant. Files are never served straight from the storage
 * backend: the serving process streams them and sets its own headers.
 */

/** A byte range, both ends included, already checked against the file size by the caller. */
export interface ByteRange {
	end: number;
	start: number;
}

export interface PublicFileBody {
	/** Number of bytes in `stream`. */
	length: number;
	/** The range that is served; null when the whole file is. */
	range: ByteRange | null;
	stream: ReadableStream<Uint8Array>;
	/** Size of the whole file. */
	totalBytes: number;
}

export interface PublicFileEntry {
	modifiedAt: Date | null;
	/** Path inside the tenant. */
	path: string;
	sizeBytes: number;
}

export interface PublicFileStore {
	/** Remove one file. Removing a file that does not exist is fine. */
	delete: (path: string) => Promise<void>;
	/** Remove every file of the tenant. Returns how many were removed. */
	deleteAll: () => Promise<number>;
	/** Open a file for reading; null when it does not exist. */
	get: (path: string, range?: ByteRange) => Promise<PublicFileBody | null>;
	/** Every file of the tenant. */
	list: () => Promise<PublicFileEntry[]>;
	/** Store `body` at `path`, replacing what was there. */
	put: (path: string, body: Blob) => Promise<void>;
	/** Bytes the tenant's files take. */
	usageBytes: () => Promise<number>;
}

export interface PublicFileDriver {
	/** A store bound to `tenant` (checked by `tenantSegments`). */
	forTenant: (tenant: string) => PublicFileStore;
	readonly name: "local" | "s3";
}

/** The range cannot be served for this file. */
export class RangeNotSatisfiableError extends Error {
	readonly totalBytes: number;

	constructor(totalBytes: number) {
		super("The requested range is outside the file");
		this.name = "RangeNotSatisfiableError";
		this.totalBytes = totalBytes;
	}
}

/** Check a range against the real size and return it with both ends inside the file. */
export function clampRange(
	range: ByteRange | undefined,
	totalBytes: number
): ByteRange | null {
	if (!range) {
		return null;
	}
	if (
		!(Number.isInteger(range.start) && Number.isInteger(range.end)) ||
		range.start < 0 ||
		range.end < range.start ||
		range.start >= totalBytes
	) {
		throw new RangeNotSatisfiableError(totalBytes);
	}
	return { end: Math.min(range.end, totalBytes - 1), start: range.start };
}
