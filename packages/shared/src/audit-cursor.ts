import { z } from "zod";

/**
 * Where a page of the account audit log ends (#273): the time of its last
 * entry and the entry's id, so that entries of the same millisecond are not
 * skipped. Written as `<ISO time>_<id>`. Links from before carry the time
 * alone and still work: they go on with everything older than that time.
 */
export interface AuditCursor {
	at: Date;
	/** Null in a link from before, which had the time alone. */
	id: string | null;
}

const CURSOR_WITH_ID = /^([^_]+)_([0-9a-f]{24})$/;
const IsoTimeSchema = z.iso.datetime();

export function formatAuditCursor(last: {
	createdAt: Date;
	id: string;
}): string {
	return `${last.createdAt.toISOString()}_${last.id}`;
}

/** Null when `text` is neither form. */
export function parseAuditCursor(text: string): AuditCursor | null {
	const match = CURSOR_WITH_ID.exec(text);
	const time = match?.[1] ?? text;
	const id = match?.[2] ?? null;
	return IsoTimeSchema.safeParse(time).success
		? { at: new Date(time), id }
		: null;
}

/** The `before` of an audit log read: the `nextCursor` of the page before. */
export const AuditCursorSchema = z
	.string()
	.refine((text) => parseAuditCursor(text) !== null, "Not a page cursor");
