import type { PolarWebhookHandlers } from "@alchemy/auth";
import {
	GameServer,
	type GameServerFields,
	GONE_SERVER_STATUSES,
} from "@alchemy/db/models/game-server.model";
import type { AccountWebhookEvent } from "@alchemy/shared/account-webhook";
import type { QueryFilter, UpdateQuery } from "mongoose";

import { accountEvent } from "../services/account-events";

/**
 * The payment events of the owner's account webhook that change nothing
 * else on a server (issue #107): a renewal, a cancellation and a refund.
 * The event and a marker of the Polar order or subscription it reports are
 * written in one update that the marker guards, so a webhook Polar sends
 * again reports nothing twice. Only a server's own plan counts, not its
 * add-ons (`billing.subscriptionId`); in usage billing every server bound
 * to the account's subscription reports it.
 */

/** One event and the update that records it once. */
interface MarkedEvent {
	event: AccountWebhookEvent;
	/** Matches a server that did not report it yet. */
	guard: Record<string, unknown>;
	/** Writes the marker `guard` reads. */
	mark: UpdateQuery<GameServerFields>;
	/** Also servers that are deleted or deleting. */
	withGone?: boolean;
}

async function report(
	subscriptionId: string,
	{ event, guard, mark, withGone = false }: MarkedEvent
): Promise<void> {
	const servers = await GameServer.find({
		"billing.subscriptionId": subscriptionId,
		...(withGone ? {} : { status: { $nin: GONE_SERVER_STATUSES } }),
	})
		.select({ userId: 1 })
		.lean()
		.exec();
	await Promise.all(
		servers.map((server) => {
			const unreported: Record<string, unknown> = { _id: server._id, ...guard };
			return GameServer.updateOne(unreported as QueryFilter<GameServerFields>, {
				...mark,
				$push: { accountEvents: accountEvent(event, server.userId) },
			}).exec();
		})
	);
}

/** The plan ends: told once, by the cancellation or else by the end itself. */
const reportCanceled = (subscriptionId: string): Promise<void> =>
	report(subscriptionId, {
		event: "billing.canceled",
		guard: { "billing.canceledSubscriptionId": { $ne: subscriptionId } },
		mark: { $set: { "billing.canceledSubscriptionId": subscriptionId } },
	});

/**
 * `handlers` that also report renewals, cancellations and refunds. A
 * handler that throws reports nothing: Polar sends the webhook again. The
 * refund goes first, because its handler ends the subscription and may
 * fail after that; the marker keeps the retry quiet.
 */
export function withAccountBillingEvents(
	handlers: PolarWebhookHandlers
): PolarWebhookHandlers {
	return {
		...handlers,
		onOrderPaid: async (payload) => {
			await handlers.onOrderPaid?.(payload);
			const { billingReason, createdAt, subscriptionId } = payload.data;
			if (billingReason !== "subscription_cycle" || !subscriptionId) {
				return;
			}
			await report(subscriptionId, {
				event: "billing.renewed",
				guard: { "billing.renewedOrderAt": { $not: { $gte: createdAt } } },
				mark: { $set: { "billing.renewedOrderAt": createdAt } },
			});
		},
		onOrderRefunded: async (payload) => {
			const { id, status, subscriptionId } = payload.data;
			if (id && subscriptionId && status === "refunded") {
				await report(subscriptionId, {
					event: "billing.refunded",
					guard: { "billing.refundedOrderIds": { $ne: id } },
					mark: { $addToSet: { "billing.refundedOrderIds": id } },
					withGone: true,
				});
			}
			await handlers.onOrderRefunded?.(payload);
		},
		onSubscriptionCanceled: async (payload) => {
			await handlers.onSubscriptionCanceled?.(payload);
			await reportCanceled(payload.data.id);
		},
		onSubscriptionRevoked: async (payload) => {
			await handlers.onSubscriptionRevoked?.(payload);
			await reportCanceled(payload.data.id);
		},
		onSubscriptionUncanceled: async (payload) => {
			await handlers.onSubscriptionUncanceled?.(payload);
			// Resumed: a later cancellation is a new event.
			await GameServer.updateMany(
				{ "billing.canceledSubscriptionId": payload.data.id },
				{ $set: { "billing.canceledSubscriptionId": null } }
			).exec();
		},
	};
}
