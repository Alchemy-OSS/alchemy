import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import {
	TrialAccount,
	type TrialAccountFields,
} from "@alchemy/db/models/trial-account.model";
import { TrialClaim } from "@alchemy/db/models/trial-claim.model";

import { canonicalEmail } from "../lib/canonical-email";
import { accountEvent } from "./account-events";
import { logActivity } from "./activity";
import { FREE_MINUTES_TOTAL, type TrialServiceDeps } from "./trial-shared";

/** The user's balance (created with the full allowance on first use). */
export async function trialAccount(
	userId: string
): Promise<TrialAccountFields> {
	const doc = await TrialAccount.findOneAndUpdate(
		{ userId },
		{
			$setOnInsert: {
				freeMinutesRemaining: FREE_MINUTES_TOTAL,
				lowHoursNotifiedAt: null,
				trialServerId: null,
				userId,
			},
		},
		{ returnDocument: "after", upsert: true }
	)
		.lean<TrialAccountFields>()
		.exec();
	if (!doc) {
		throw new Error("trial account upsert returned nothing");
	}
	return doc;
}

/** The user's live trial server id (a deleted one frees the slot). */
export async function liveTrialServer(userId: string): Promise<string | null> {
	const server = await GameServer.findOne({
		status: { $nin: ["deleted", "deleting"] },
		"trial.active": true,
		userId,
	})
		.select({ _id: 1 })
		.lean()
		.exec();
	return server ? server._id.toString() : null;
}

/** Whether the user's canonical email already started a trial on another account. */
export async function emailClaimedElsewhere(user: {
	email?: string | null;
	id: string;
}): Promise<boolean> {
	if (!user.email) {
		return false;
	}
	const claimed = await TrialClaim.findOne({
		canonicalEmail: canonicalEmail(user.email),
	})
		.select({ userId: 1 })
		.lean()
		.exec();
	return Boolean(claimed && claimed.userId !== user.id);
}

/** End the trial of a server (plan upgrade): it is billed normally from now on. */
export async function endServerTrial(
	store: TrialServiceDeps["store"],
	server: GameServerDoc,
	/** Extra fields set in the same update (a paid upgrade's billing mode). */
	extra: Record<string, unknown> = {}
): Promise<GameServerDoc | null> {
	const serverId = server._id.toString();
	const updated = await store.update(
		serverId,
		{
			// Issue #107: only a paid upgrade sets the billing mode.
			...("billing.mode" in extra
				? {
						$push: {
							accountEvents: accountEvent("billing.paid", server.userId),
						},
					}
				: {}),
			// v5 B2: the paid server starts without the Static IP add-on (it
			// had no Floating IP as a trial); the owner may add it later.
			$set: {
				...extra,
				"autoWake.enabled": false,
				staticIp: false,
				trial: null,
			},
		},
		// #64: ends once; a second call (a repeated webhook) changes nothing.
		{ "trial.active": true }
	);
	if (!updated) {
		return null;
	}
	await TrialAccount.updateOne(
		{ trialServerId: serverId },
		{ $set: { trialServerId: null } }
	).exec();
	await logActivity({
		message: "Free trial ended: the server is now on a paid plan",
		serverId,
		type: "trial.ended",
	});
	return updated;
}
