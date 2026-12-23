import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import type { AccountPreferencesInput } from "@alchemy/shared/account-preferences";
import mongoose from "mongoose";

function users() {
	return mongoose.connection.collection<{
		_id: mongoose.Types.ObjectId;
		timeZone?: string | null;
	}>("user");
}

/** The zone the user picked by hand; null = Auto (the browser's own zone). */
export async function accountTimeZone(userId: string): Promise<string | null> {
	const row = isObjectIdString(userId)
		? await users().findOne(
				{ _id: toObjectId(userId) },
				{ projection: { timeZone: 1 } }
			)
		: null;
	return row?.timeZone ?? null;
}

/** `PATCH /api/account`: save how the account likes things shown. */
export async function saveAccountPreferences(
	userId: string,
	{ timeZone }: AccountPreferencesInput,
	now = new Date()
): Promise<void> {
	await users().updateOne(
		{ _id: toObjectId(userId) },
		{ $set: { timeZone, updatedAt: now } }
	);
}
