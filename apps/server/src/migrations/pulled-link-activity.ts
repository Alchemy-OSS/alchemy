import { ActivityLog } from "@alchemy/db/models/activity-log.model";

import { createLogger } from "../lib/logger";
import { urlForLog } from "../lib/redact";

const log = createLogger("migrations.pulled-links");

/** A login, query string or fragment: what #70 keeps out of new rows. */
const LINK_EXTRAS = /[@?#]/;
const BATCH_SIZE = 100;

/** The message and link of one old `files.pull` row with the extras cut. */
export function scrubPulledLink(
	message: string,
	url: string
): { message: string; url: string } {
	const safe = urlForLog(url);
	return { message: message.split(url).join(safe), url: safe };
}

/**
 * #89 (L8) boot migration (idempotent): #70 cut new `files.pull` activity
 * rows down to scheme, host and path, but rows from before it still show
 * every member the whole link, with any login or signed query string.
 * Rewrite those rows the same way; a scrubbed row no longer matches.
 */
export async function migratePulledLinkActivity(): Promise<number> {
	let scrubbed = 0;
	const cursor = ActivityLog.find({
		"metadata.url": { $regex: LINK_EXTRAS.source },
		type: "files.pull",
	})
		.select({ message: 1, metadata: 1 })
		.lean()
		.batchSize(BATCH_SIZE)
		.cursor();
	for await (const row of cursor) {
		const url = row.metadata?.url;
		if (typeof url !== "string") {
			continue;
		}
		const next = scrubPulledLink(row.message, url);
		await ActivityLog.updateOne(
			{ _id: row._id },
			{ $set: { message: next.message, "metadata.url": next.url } }
		).exec();
		scrubbed += 1;
	}
	if (scrubbed > 0) {
		log.info("scrubbed links of old file downloads", { scrubbed });
	}
	return scrubbed;
}
