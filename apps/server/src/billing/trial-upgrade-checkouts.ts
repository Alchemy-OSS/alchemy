import type { PolarClient } from "@alchemy/auth/lib/payments";
import {
	GameServer,
	type GameServerDoc,
	GONE_SERVER_STATUSES,
} from "@alchemy/db/models/game-server.model";

import { createLogger } from "../lib/logger";
import { logActivity } from "../services/activity";
import {
	listedUpgradeCheckout,
	type PaymentEvent,
	paymentBindingFields,
} from "./payment-binding";
import { revokeLater } from "./revoke-outbox";

/**
 * #89: a trial server may have several upgrade checkouts open at once (two
 * tabs, or a second plan chosen before paying the first). Each one is
 * listed in `billing.upgradeCheckouts`, so a paid one is honoured even when
 * a newer checkout replaced `billing.checkoutId`. The first paid checkout
 * upgrades the server; a second one paid after that is never silently
 * dropped: its subscription is ended and the payment is flagged for a
 * refund (`endDuplicateUpgrade`).
 */

const log = createLogger("billing");

/** Open upgrade checkouts kept per server (older ones have expired). */
export const UPGRADE_CHECKOUTS_KEPT = 10;

/** Activity type of a paid upgrade checkout that bought nothing. */
export const DUPLICATE_UPGRADE_ACTIVITY = "billing.duplicate_payment";

/** Mongo update recording a new trial-upgrade checkout of the server. */
export function recordUpgradeCheckout(checkoutId: string, planId: string) {
	return {
		$push: {
			"billing.upgradeCheckouts": {
				$each: [{ checkoutId, planId }],
				$slice: -UPGRADE_CHECKOUTS_KEPT,
			},
		},
		$set: { "billing.checkoutId": checkoutId, "trial.upgradePlanId": planId },
	};
}

/** Plans a trial server's payment may buy: every open upgrade target. */
export function trialPlans(
	server: Pick<GameServerDoc, "billing" | "trial">
): string[] {
	if (!server.trial?.active) {
		return [];
	}
	const listed = (server.billing?.upgradeCheckouts ?? []).map(
		(each) => each.planId
	);
	return [server.trial.upgradePlanId, ...listed].filter(
		(planId): planId is NonNullable<typeof planId> => Boolean(planId)
	);
}

/**
 * The plan a trial-upgrade payment buys: the plan of the checkout that was
 * paid, else the latest target. Null when the server is not on a trial.
 */
export function trialUpgradePlan(
	server: Pick<GameServerDoc, "billing" | "trial">,
	checkoutId: string | null | undefined
): string | null {
	if (!server.trial?.active) {
		return null;
	}
	return (
		listedUpgradeCheckout(server, checkoutId)?.planId ??
		server.trial.upgradePlanId ??
		null
	);
}

/**
 * How a payment was recorded: `bound`, `lost` (another subscription already
 * pays for the server) or `gone` (the server was deleted meanwhile).
 */
export type BindResult = "bound" | "gone" | "lost";

/**
 * Record the Polar ids of a verified payment on the server, unless it was
 * deleted since it was read (#265). A listed upgrade checkout binds only
 * while no other subscription is bound (two paid checkouts racing): it
 * leaves the list and, during the trial, sets the plan it paid for. One
 * that lost is handled by `endDuplicateUpgrade`.
 */
export async function bindPayment(
	polar: PolarClient | null,
	server: GameServerDoc,
	input: PaymentEvent
): Promise<BindResult> {
	const set = paymentBindingFields(input);
	const { subscriptionId } = input;
	const paidBy = subscriptionId
		? { $addToSet: { "billing.paidSubscriptionIds": subscriptionId } }
		: {};
	const filter: Record<string, unknown> = {
		_id: server._id,
		status: { $nin: GONE_SERVER_STATUSES },
	};
	const listed = listedUpgradeCheckout(server, input.checkoutId);
	if (!listed) {
		if (Object.keys(set).length === 0) {
			return "bound";
		}
		const saved = await GameServer.updateOne(filter, {
			...paidBy,
			$set: set,
		}).exec();
		return saved.matchedCount > 0 ? "bound" : "gone";
	}
	if (subscriptionId) {
		filter["billing.subscriptionId"] = { $in: [null, subscriptionId] };
	}
	if (server.trial?.active) {
		filter["trial.active"] = true;
		set["trial.upgradePlanId"] = listed.planId;
	}
	const result = await GameServer.updateOne(filter, {
		...paidBy,
		$pull: { "billing.upgradeCheckouts": { checkoutId: listed.checkoutId } },
		$set: set,
	}).exec();
	if (result.matchedCount > 0) {
		return "bound";
	}
	const fresh = await GameServer.findById(server._id).exec();
	if (fresh && GONE_SERVER_STATUSES.includes(fresh.status)) {
		return "gone";
	}
	await endDuplicateUpgrade(polar, fresh ?? server, input);
	return "lost";
}

/**
 * A listed upgrade checkout was paid but cannot be honoured: another
 * subscription already pays for the server (the other tab was paid first,
 * so the plan changed already). Its subscription is ended so it never
 * renews, and the payment is recorded for a refund. The checkout leaves the
 * list last, so an event that was cut off is handled when it comes again.
 * Returns whether the event was such a payment.
 */
export async function endDuplicateUpgrade(
	polar: PolarClient | null,
	server: GameServerDoc,
	input: PaymentEvent
): Promise<boolean> {
	const listed = listedUpgradeCheckout(server, input.checkoutId);
	const subscriptionId = input.subscriptionId ?? null;
	const recorded = server.billing?.subscriptionId ?? null;
	if (!(listed && subscriptionId && subscriptionId !== recorded)) {
		return false;
	}
	const serverId = server._id.toString();
	const metadata = { ...listed, subscriptionId };
	log.error("paid upgrade checkout not applied; refund it", {
		...metadata,
		serverId,
	});
	await logActivity({
		message:
			"A second upgrade checkout was paid after the plan changed; its subscription was ended and the payment is due for a refund",
		metadata,
		serverId,
		type: DUPLICATE_UPGRADE_ACTIVITY,
	});
	if (polar) {
		try {
			await polar.subscriptions.revoke({ id: subscriptionId });
		} catch (error) {
			const what = "duplicate upgrade subscription revoke failed";
			await revokeLater(what, { error, serverId, subscriptionId });
		}
	}
	await GameServer.updateOne(
		{ _id: server._id },
		{ $pull: { "billing.upgradeCheckouts": { checkoutId: listed.checkoutId } } }
	).exec();
	return true;
}
