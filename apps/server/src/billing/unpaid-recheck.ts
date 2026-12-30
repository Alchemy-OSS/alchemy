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
 * #241: whether the account of an hourly billed server still owes an
 * invoice, after settling what Polar has as paid. Polar keeps the
 * subscription active after it gave up on an invoice (a voided order), so
 * an active subscription alone does not mean that the account paid.
 */
export async function owesUsageInvoice(
	unpaid: AccountUnpaidDeps,
	server: Pick<GameServerDoc, "billing" | "userId">,
	subscriptionId: string | null | undefined
): Promise<boolean> {
	if (server.billing?.mode !== "usage") {
		return false;
	}
	if (subscriptionId) {
		await settleRecoveredSubscription(unpaid, subscriptionId);
	}
	return await unpaid.invoices.hasOpen(server.userId.toString());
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
	if (await owesUsageInvoice(unpaid, server, subscriptionId)) {
		return false;
	}
	await billing.markPaid({
		currentPeriodEnd: live.currentPeriodEnd,
		customerId: live.customerId,
		// The server's own subscription, whichever Polar customer it is on.
		externalCustomerId: server.userId.toString(),
		productId: live.productId,
		serverId: server._id.toString(),
		subscriptionId,
	});
	return Boolean(
		await GameServer.exists({ _id: server._id, suspendedAt: null }).exec()
	);
}
