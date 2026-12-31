import type { PolarClient } from "@alchemy/auth/lib/payments";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";

import type { OpsEvent } from "../services/platform-watchdog";

export interface RejectedPaymentDeps {
	/** Tells the operators; without it a rejected payment is only logged. */
	alert?: (event: OpsEvent) => Promise<void>;
	polar: PolarClient | null;
}

/**
 * Tells the operators about a payment that bought nothing, once per
 * subscription of the server however often its events come.
 */
export async function alertOnce(
	{ alert }: Pick<RejectedPaymentDeps, "alert">,
	server: Pick<GameServerDoc, "_id">,
	subscriptionId: string,
	event: OpsEvent
): Promise<void> {
	if (!alert) {
		return;
	}
	const claimed = await GameServer.updateOne(
		{
			_id: server._id,
			"billing.rejectedSubscriptionIds": { $ne: subscriptionId },
		},
		{ $addToSet: { "billing.rejectedSubscriptionIds": subscriptionId } }
	).exec();
	if (claimed.modifiedCount === 1) {
		await alert(event);
	}
}
