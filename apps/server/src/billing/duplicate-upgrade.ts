import type { PolarClient } from "@alchemy/auth/lib/payments";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import type { UpgradeCheckout } from "@alchemy/db/models/game-server-billing";

import { createLogger, errorMessage } from "../lib/logger";
import { waitWithLease } from "../lib/server-action-lock";
import { logActivity } from "../services/activity";
import { alertOnce, type RejectedPaymentDeps } from "./alert-once";
import {
	type CheckoutOrder,
	checkoutOrder,
	refundRest,
} from "./checkout-refund";
import { listedUpgradeCheckout, type PaymentEvent } from "./payment-binding";
import { revokeLater } from "./revoke-outbox";
import { revokeSubscription } from "./transfer-settlement";

/**
 * A second trial-upgrade checkout of one server that was paid after the
 * first one changed the plan (#89). It bought nothing: its payment is
 * refunded in full and its subscription is ended (#307).
 */

const log = createLogger("billing.duplicate-upgrade");

/** Activity type of a paid upgrade checkout that bought nothing. */
export const DUPLICATE_UPGRADE_ACTIVITY = "billing.duplicate_payment";

const LEASE_MS = 60_000;

type Duplicate = UpgradeCheckout & { subscriptionId: string };

/** Ends the subscription; one that Polar does not end now is queued. */
async function endSubscription(
	polar: PolarClient,
	serverId: string,
	subscriptionId: string
): Promise<void> {
	try {
		await revokeSubscription(polar, subscriptionId);
	} catch (error) {
		const what = "duplicate upgrade subscription revoke failed";
		await revokeLater(what, { error, serverId, subscriptionId });
	}
}

/**
 * Refunds and ends one duplicate; the caller holds its lease. The checkout
 * leaves the list last, and only once its paid order was found and
 * refunded: until then the next event of the payment tries again.
 */
async function settleDuplicate(
	deps: RejectedPaymentDeps,
	polar: PolarClient,
	server: GameServerDoc,
	duplicate: Duplicate
): Promise<void> {
	const { checkoutId, subscriptionId } = duplicate;
	const serverId = server._id.toString();
	const listed = await GameServer.exists({
		_id: server._id,
		"billing.upgradeCheckouts.checkoutId": checkoutId,
	}).exec();
	if (!listed) {
		return; // Another event of this payment settled it.
	}
	let failure: unknown = null;
	let order: CheckoutOrder | null = null;
	try {
		order = await checkoutOrder(polar, { checkoutId, subscriptionId });
		await refundRest(
			polar,
			order,
			"Second upgrade payment for a server whose plan had changed already"
		);
	} catch (error) {
		failure = error;
		log.error("refund of a second upgrade checkout failed", {
			error: errorMessage(error),
			serverId,
			subscriptionId,
		});
	}
	await endSubscription(polar, serverId, subscriptionId);
	if (failure) {
		await alertOnce(deps, server, subscriptionId, {
			key: `duplicate_upgrade_refund:${subscriptionId}`,
			message: `Subscription ${subscriptionId} was paid for an upgrade of server ${serverId}, whose plan had changed already. The refund failed. It is tried again when Polar repeats the event; check the order at Polar and refund it by hand if it is still not refunded.`,
			title: "Refund of a second upgrade payment failed",
		});
		throw failure;
	}
	if (!order) {
		log.warn("second upgrade checkout has no paid order yet", {
			...duplicate,
			serverId,
		});
		return;
	}
	await logActivity({
		message:
			"A second upgrade checkout was paid after the plan changed; its payment was refunded and its subscription ended",
		// The whole order: an event that was cut off may have refunded it.
		metadata: { ...duplicate, refundedCents: order.netAmount },
		serverId,
		type: DUPLICATE_UPGRADE_ACTIVITY,
	});
	await GameServer.updateOne(
		{ _id: server._id },
		{ $pull: { "billing.upgradeCheckouts": { checkoutId } } }
	).exec();
}

/**
 * A listed upgrade checkout was paid but cannot be honoured: another
 * subscription already pays for the server (the other tab was paid first,
 * so the plan changed already). It is refunded once, however often its
 * events come, and its subscription is ended so it never renews. When the
 * refund fails the operators are told and the error is thrown at the end,
 * so Polar sends the event again. Returns whether the event was such a
 * payment.
 */
export async function endDuplicateUpgrade(
	deps: RejectedPaymentDeps,
	server: GameServerDoc,
	input: PaymentEvent
): Promise<boolean> {
	const listed = listedUpgradeCheckout(server, input.checkoutId);
	const subscriptionId = input.subscriptionId ?? null;
	const recorded = server.billing?.subscriptionId ?? null;
	if (!(listed && subscriptionId && subscriptionId !== recorded)) {
		return false;
	}
	const { polar } = deps;
	const duplicate = { ...listed, subscriptionId };
	if (!polar) {
		log.error("paid upgrade checkout not applied; refund it", {
			...duplicate,
			serverId: server._id.toString(),
		});
		return true;
	}
	await waitWithLease(`duplicate-upgrade:${subscriptionId}`, LEASE_MS, () =>
		settleDuplicate(deps, polar, server, duplicate)
	);
	return true;
}
