import { z } from "zod";

/** A container image pinned by digest: `registry/repository@sha256:<64 hex>`. */
export const NODE_IMAGE_PATTERN =
	/^[a-z0-9]+(?:[._-][a-z0-9]+)*(?::\d{1,5})?(?:\/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*)+@sha256:[0-9a-f]{64}$/;
export const NodeImageSchema = z
	.string()
	.max(400)
	.regex(
		NODE_IMAGE_PATTERN,
		"must be registry/repository@sha256:<64 hex> (a tag alone is refused)"
	);
