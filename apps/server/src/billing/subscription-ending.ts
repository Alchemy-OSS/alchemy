import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";

import { conflict } from "../lib/errors";

/** What Polar's subscription events say about its end. */
interface EndingSubscription {
	cancelAtPeriodEnd?: boolean | null;
	id: string;
}

/**
 * Issue #165: remembers on every server bound to the subscription whether
 * it ends with the current period, so the panel says "ends" and not
 * "renews". Taken from the event itself: Polar also sends
 * `subscription.updated` with status "active" for a cancellation, so an
 * active subscription alone does not mean that it renews. `fields` are
 * saved in the same write.
 */
export async function recordEnding(
	subscription: EndingSubscription,
	fields: Record<string, unknown> = {}
): Promise<void> {
	const set: Record<string, unknown> = {
		...fields,
		"billing.endingSubscriptionId": subscription.cancelAtPeriodEnd
			? subscription.id
			: null,
	};
	await GameServer.updateMany(
		{ "billing.subscriptionId": subscription.id },
		{ $set: set }
	).exec();
}

/**
 * The subscription a plan change moves; refuses (409) without one, and
 * for one that is set to end, which Polar would refuse to change (#212).
 */
export function changeableSubscription(
	billing: Pick<
		GameServerDoc["billing"],
		"endingSubscriptionId" | "subscriptionId"
	>
): string {
	const { endingSubscriptionId, subscriptionId } = billing;
	if (!subscriptionId) {
		throw conflict(
			"This server has no active subscription to change",
			"invalid_state"
		);
	}
	if (endingSubscriptionId === subscriptionId) {
		throw conflict(
			"This server's plan is set to end. Resume it in the billing portal first, then change it",
			"subscription_ending"
		);
	}
	return subscriptionId;
}
