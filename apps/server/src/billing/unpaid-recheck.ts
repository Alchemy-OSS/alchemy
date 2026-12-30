import type { PolarClient } from "@alchemy/auth/lib/payments";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";

import {
	type AccountUnpaidDeps,
	RECOVERED_STATUSES,
	settleRecoveredSubscription,
} from "./account-unpaid";
import type { PaymentEvent } from "./payment-binding";

/** What the recheck uses of `BillingService`. */
export interface RecheckBilling {
	markPaid: (input: PaymentEvent) => Promise<void>;
	readonly polar: PolarClient | null;
	readonly unpaid: AccountUnpaidDeps;
}

/**
 * #208: asks Polar whether the subscription of a suspended server is paid
 * after all (its event was lost, or a late failure suspended it) and lifts
 * the suspension through the path of a payment event. Returns whether the
 * server is no longer suspended. A failed lookup throws: the caller must
 * not go on as if nothing was paid.
 */
export async function recoverPaidServer(
	billing: RecheckBilling,
	server: GameServerDoc
): Promise<boolean> {
	const { polar, unpaid } = billing;
	const subscriptionId = server.billing?.subscriptionId;
	if (!(polar && subscriptionId)) {
		return false;
	}
	const live = await polar.subscriptions.get({ id: subscriptionId });
	if (!RECOVERED_STATUSES.has(live.status)) {
		return false;
	}
	await settleRecoveredSubscription(unpaid, subscriptionId);
	const userId = server.userId.toString();
	// By the hour, an invoice Polar gave up on leaves the subscription active.
	if (
		server.billing.mode === "usage" &&
		(await unpaid.invoices.hasOpen(userId))
	) {
		return false;
	}
	await billing.markPaid({
		currentPeriodEnd: live.currentPeriodEnd,
		customerId: live.customerId,
		// The server's own subscription, whichever Polar customer it is on.
		externalCustomerId: userId,
		productId: live.productId,
		serverId: server._id.toString(),
		subscriptionId,
	});
	return Boolean(
		await GameServer.exists({ _id: server._id, suspendedAt: null }).exec()
	);
}
