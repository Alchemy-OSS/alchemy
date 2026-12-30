import { z } from "zod";

/**
 * Writing a text file without losing somebody else's work.
 *
 *   GET /api/servers/:id/files/content?path= -> { content, size, revision }
 *   PUT /api/servers/:id/files/content { path, content, createOnly?, expectedRevision? }
 *
 * `revision` names the content that was read. Sent back as
 * `expectedRevision`, the write is refused with 409 `file_changed` when the
 * file holds something else by then (the game, SFTP, another member).
 * `createOnly` refuses with 409 `already_exists` when the file is there.
 * Without either, a write replaces the file, as it always did.
 */
export const FILE_CHANGED_CODE = "file_changed";
export const FILE_EXISTS_CODE = "already_exists";

const REVISION_MAX_CHARS = 128;

export const FileContentResponseSchema = z.object({
	content: z.string(),
	/** Absent from older APIs: the client then writes without a check. */
	revision: z.string().optional(),
	size: z.number(),
});
export type FileContentResponse = z.infer<typeof FileContentResponseSchema>;

export const WriteFileInputSchema = z.object({
	content: z.string(),
	createOnly: z.boolean().optional(),
	expectedRevision: z.string().min(1).max(REVISION_MAX_CHARS).optional(),
	path: z.string(),
});
export type WriteFileInput = z.infer<typeof WriteFileInputSchema>;

export const WriteFileResponseSchema = z.object({
	ok: z.literal(true),
	/** Of the content just written, for the next save. */
	revision: z.string().optional(),
});
export type WriteFileResponse = z.infer<typeof WriteFileResponseSchema>;

/**
 * Params of the agent RPC `fs.writeText`. Agents that do not know
 * `createOnly` drop it, so the control plane looks for the file first.
 */
export const FsWriteTextParamsSchema = z.object({
	content: z.string(),
	createOnly: z.boolean().optional(),
	path: z.string(),
});
