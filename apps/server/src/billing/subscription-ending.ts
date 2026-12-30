import { GameServer } from "@alchemy/db/models/game-server.model";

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
