import mongoose from "mongoose";

import { createLogger } from "../lib/logger";

const log = createLogger("migrations.drop-waitlist");

/**
 * The collection of the waitlist that was removed when every region opened
 * (go-live, 30 Nov 2026). It held emails of people waiting for a sold-out
 * plan or a region that was not open yet; with no waitlist they have no
 * purpose, so they are not kept.
 */
export const WAITLIST_COLLECTION = "waitlist_entries";

/** MongoDB's NamespaceNotFound: the collection is already gone. */
const NAMESPACE_NOT_FOUND = 26;

/** The parts of a MongoDB database handle the migration uses. */
export interface DroppableDb {
	dropCollection: (name: string) => Promise<unknown>;
	listCollections: (
		filter: { name: string },
		options: { nameOnly: true }
	) => { toArray: () => Promise<unknown[]> };
}

/**
 * One-time startup migration (idempotent): drop {@link WAITLIST_COLLECTION}
 * with every email in it. Returns true when this run dropped it, false
 * when it was already gone (also when another API instance dropped it
 * between the check and the drop).
 */
export async function dropWaitlistCollection(
	db: DroppableDb | undefined = mongoose.connection.db
): Promise<boolean> {
	if (!db) {
		throw new Error("MongoDB is not connected");
	}
	const found = await db
		.listCollections({ name: WAITLIST_COLLECTION }, { nameOnly: true })
		.toArray();
	if (found.length === 0) {
		return false;
	}
	try {
		await db.dropCollection(WAITLIST_COLLECTION);
	} catch (error) {
		if ((error as { code?: unknown }).code === NAMESPACE_NOT_FOUND) {
			return false;
		}
		throw error;
	}
	log.info("dropped the removed waitlist and its emails", {
		collection: WAITLIST_COLLECTION,
	});
	return true;
}
