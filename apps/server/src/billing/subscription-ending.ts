import type { PolarClient } from "@alchemy/auth/lib/payments";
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
 * Whether the subscription ends with its period. Polar's events come late
 * and out of order (#268), so one that disagrees with what is stored is
 * checked with Polar, whose answer counts. A failed lookup throws: Polar
 * sends the event again.
 */
async function endsWithPeriod(
	polar: PolarClient | null,
	subscription: EndingSubscription
): Promise<{ changed: boolean; ends: boolean }> {
	const { id } = subscription;
	const said = Boolean(subscription.cancelAtPeriodEnd);
	const changed = Boolean(
		await GameServer.exists({
			"billing.endingSubscriptionId": said ? { $ne: id } : id,
			"billing.subscriptionId": id,
		}).exec()
	);
	if (!(changed && polar)) {
		return { changed, ends: said };
	}
	const live = await polar.subscriptions.get({ id });
	return { changed, ends: live.cancelAtPeriodEnd ?? said };
}

/**
 * Issue #165: remembers on every server bound to the subscription whether
 * it ends with the current period, so the panel says "ends" and not
 * "renews", and returns it. Polar also sends `subscription.updated` with
 * status "active" for a cancellation, so an active subscription alone does
 * not mean that it renews. `fields` are saved in the same write. An event
 * that changes nothing leaves the end alone: another one may be setting it.
 */
export async function recordEnding(
	polar: PolarClient | null,
	subscription: EndingSubscription,
	fields: Record<string, unknown> = {}
): Promise<boolean> {
	const { changed, ends } = await endsWithPeriod(polar, subscription);
	const set: Record<string, unknown> = { ...fields };
	if (changed) {
		set["billing.endingSubscriptionId"] = ends ? subscription.id : null;
	}
	if (Object.keys(set).length > 0) {
		await GameServer.updateMany(
			{ "billing.subscriptionId": subscription.id },
			{ $set: set }
		).exec();
	}
	return ends;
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
