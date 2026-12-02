import type { Model } from "mongoose";

const DUPLICATE_KEY = 11_000;

/**
 * Create the document `_id` with `defaults` when it is missing. Two
 * concurrent first writes race on the unique `_id`; the loser's duplicate
 * key error means the document now exists, which is all this wants.
 */
export async function ensureDocument(
	// biome-ignore lint/suspicious/noExplicitAny: models of different schemas
	model: Model<any>,
	id: string,
	defaults: Record<string, unknown>
): Promise<void> {
	try {
		await model
			.updateOne({ _id: id }, { $setOnInsert: defaults }, { upsert: true })
			.exec();
	} catch (error) {
		if ((error as { code?: unknown } | null)?.code !== DUPLICATE_KEY) {
			throw error;
		}
	}
}
