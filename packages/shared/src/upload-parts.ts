import { z } from "zod";

const MIB = 1024 * 1024;

/** The largest file that can be uploaded. */
export const UPLOAD_FILE_MAX_BYTES = 2 * 1024 * MIB;
/** The most bytes of one part of a file that is uploaded in parts. */
export const UPLOAD_PART_MAX_BYTES = 32 * MIB;
/**
 * The most file bytes our own clients put in one request (#295): Cloudflare,
 * in front of the hosted API, refuses requests of more than 100 MB.
 */
export const UPLOAD_REQUEST_MAX_BYTES = 90 * MIB;
/** Most files of one multipart upload request. */
export const UPLOAD_REQUEST_MAX_FILES = 100;

/** `POST /api/servers/{id}/files/uploads`. */
export const StartUploadInputSchema = z.object({
	name: z.string().min(1).max(4096).meta({
		description: "File name, or a path below `path`. Missing folders are made.",
	}),
	path: z.string().max(4096).default("").meta({
		description: "Folder the file goes to; empty for the top folder.",
	}),
	size: z.number().int().min(0).max(UPLOAD_FILE_MAX_BYTES).meta({
		description: "Size of the whole file in bytes.",
	}),
});
export type StartUploadInput = z.input<typeof StartUploadInputSchema>;

export const StartUploadResponseSchema = z.object({
	/** Most bytes one part may have. */
	partMaxBytes: z.number().int(),
	uploadId: z.string(),
});
export type StartUploadResponse = z.infer<typeof StartUploadResponseSchema>;

/** `PUT /api/servers/{id}/files/uploads/{uploadId}`. */
export const UploadPartQuerySchema = z.object({
	offset: z.coerce.number().int().min(0).max(UPLOAD_FILE_MAX_BYTES).meta({
		description: "Where in the file this part starts, in bytes.",
	}),
});

/** The files of one request, or one file that is sent in parts. */
export type UploadStep<T> = { files: T[] } | { inParts: T };

/**
 * How to send files so that no request is too large: the small ones together,
 * in as few requests as possible, and each large one in parts.
 */
export function planUpload<T extends { size: number }>(
	files: readonly T[]
): UploadStep<T>[] {
	const steps: UploadStep<T>[] = [];
	let batch: T[] = [];
	let bytes = 0;
	const flush = () => {
		if (batch.length > 0) {
			steps.push({ files: batch });
		}
		batch = [];
		bytes = 0;
	};
	for (const file of files) {
		if (file.size > UPLOAD_REQUEST_MAX_BYTES) {
			flush();
			steps.push({ inParts: file });
			continue;
		}
		if (
			batch.length === UPLOAD_REQUEST_MAX_FILES ||
			bytes + file.size > UPLOAD_REQUEST_MAX_BYTES
		) {
			flush();
		}
		batch.push(file);
		bytes += file.size;
	}
	flush();
	return steps;
}
