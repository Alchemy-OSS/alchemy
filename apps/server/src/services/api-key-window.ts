import { toObjectId } from "@alchemy/db/ids";
import {
	API_KEY_RATE_LIMIT_MAX_REQUESTS,
	API_KEY_RATE_LIMIT_WINDOW_MS,
} from "@alchemy/shared/api-keys";
import mongoose from "mongoose";

/**
 * The rate limit of an API key (#195): a fixed window of one minute that
 * starts with the first request after the last window ended. A key that
 * stays under the limit in every minute is never refused, however long it
 * keeps going.
 *
 * The apiKey plugin's own limiter is off: it starts its count again only
 * after a minute without any request, so a steady caller ran into it.
 *
 * The window lives on the key's own row, in a field the plugin does not
 * know, and one atomic update counts a request. So requests at the same
 * time cannot share a place, a restart or a second API process keeps the
 * count, and it goes away with the key. Rows from before have no window
 * and start one; the plugin's old `requestCount` is not read.
 */

interface KeyWindowRow {
	_id: mongoose.Types.ObjectId;
	rateWindow?: { count: number; endsAt: Date };
}

export type KeyWindowAnswer =
	| { allowed: true }
	| { allowed: false; retryAfterSeconds: number };

const WINDOW_SECONDS = API_KEY_RATE_LIMIT_WINDOW_MS / 1000;

/** Whole seconds until `endsAt`: at least 1, at most one window. */
export function secondsUntil(endsAt: Date, now = Date.now()): number {
	const seconds = Math.ceil((endsAt.getTime() - now) / 1000);
	return Math.min(WINDOW_SECONDS, Math.max(1, seconds));
}

/** Count one request of a key. Null when the key's row is gone. */
export async function countKeyRequest(
	keyId: string
): Promise<KeyWindowAnswer | null> {
	const row = await mongoose.connection
		.collection<KeyWindowRow>("apikey")
		.findOneAndUpdate(
			{ _id: toObjectId(keyId) },
			[
				{
					$set: {
						rateWindow: {
							$cond: [
								// No window yet compares as null, which is never greater.
								{ $gt: ["$rateWindow.endsAt", "$$NOW"] },
								{
									count: { $add: ["$rateWindow.count", 1] },
									endsAt: "$rateWindow.endsAt",
								},
								{
									count: 1,
									endsAt: { $add: ["$$NOW", API_KEY_RATE_LIMIT_WINDOW_MS] },
								},
							],
						},
					},
				},
			],
			{ projection: { rateWindow: 1 }, returnDocument: "after" }
		);
	if (!row?.rateWindow) {
		return null;
	}
	const { count, endsAt } = row.rateWindow;
	return count > API_KEY_RATE_LIMIT_MAX_REQUESTS
		? { allowed: false, retryAfterSeconds: secondsUntil(endsAt) }
		: { allowed: true };
}
