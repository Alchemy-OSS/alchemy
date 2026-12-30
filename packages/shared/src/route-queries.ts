import { z } from "zod";

/**
 * Parameters that a route and its entry in the API document read from one
 * place, so the document cannot name another limit or default.
 */

/** `GET /api/servers/{id}/activity`. */
export const ActivityQuerySchema = z.object({
	limit: z.coerce.number().int().min(1).max(500).default(100),
});

/** `?path=` of a folder: without it the top folder of the server's files. */
export const FolderQuerySchema = z.object({
	path: z.string().max(4096).default(""),
});

/** The header that lets a client repeat a create without a second server. */
export const IDEMPOTENCY_HEADER = "Idempotency-Key";
export const IdempotencyKeySchema = z.string().regex(/^[\w:.-]{8,128}$/);
