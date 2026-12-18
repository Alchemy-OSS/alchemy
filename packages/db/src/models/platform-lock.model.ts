import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * A named lease shared by every API instance (v3 H11), e.g. `"usage"`: only
 * the holder of an unexpired lease runs the guarded loop (Polar usage
 * reporting). `_id` is the lock name.
 */
export interface PlatformLockFields {
	_id: string;
	lockedBy: string | null;
	lockedUntil: Date | null;
}

const platformLockSchema = new Schema<PlatformLockFields>(
	{
		_id: { required: true, type: String },
		lockedBy: { default: null, type: String },
		lockedUntil: { default: null, type: Date },
	},
	{ collection: "platform_locks", versionKey: false }
);

export const PlatformLock: Model<PlatformLockFields> =
	(mongoose.models.PlatformLock as Model<PlatformLockFields> | undefined) ??
	mongoose.model<PlatformLockFields>("PlatformLock", platformLockSchema);

/**
 * Take (or renew) the lease `name` for `holder` until `now + leaseMs`.
 * Returns false while another holder's lease is unexpired.
 *
 * A held lease is never upserted against: that collides on `_id` and the
 * database logs a duplicate-key error for every busy try (#66). The free or
 * own lease is taken with a plain conditional update, and only a missing
 * lease document is inserted.
 */
export async function acquirePlatformLock(
	name: string,
	holder: string,
	leaseMs: number,
	now = new Date()
): Promise<boolean> {
	const lockedUntil = new Date(now.getTime() + leaseMs);
	try {
		const doc = await PlatformLock.findOneAndUpdate(
			{
				_id: name,
				$or: [
					{ lockedBy: holder },
					{ lockedUntil: null },
					{ lockedUntil: { $lte: now } },
				],
			},
			{ $set: { lockedBy: holder, lockedUntil } },
			{ returnDocument: "after" }
		)
			.lean()
			.exec();
		if (doc) {
			return doc.lockedBy === holder;
		}
		// No free lease matched: either another holder has it (the upsert
		// below then matches it and changes nothing) or it does not exist yet.
		const created = await PlatformLock.updateOne(
			{ _id: name },
			{ $setOnInsert: { lockedBy: holder, lockedUntil } },
			{ upsert: true }
		).exec();
		return created.upsertedCount === 1;
	} catch (error) {
		// The upsert raced another holder that owns an unexpired lease.
		if ((error as { code?: unknown } | null)?.code === 11_000) {
			return false;
		}
		throw error;
	}
}

/** Release the lease if `holder` still owns it. */
export async function releasePlatformLock(
	name: string,
	holder: string
): Promise<void> {
	await PlatformLock.updateOne(
		{ _id: name, lockedBy: holder },
		{ $set: { lockedBy: null, lockedUntil: null } }
	).exec();
}
