import type { PolarClient } from "@alchemy/auth/lib/payments";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { PendingRevoke } from "@alchemy/db/models/pending-revoke.model";

import { createLogger, errorMessage } from "../lib/logger";
import { RECOVERED_STATUSES } from "./account-unpaid";
import { alertOnce, type RejectedPaymentDeps } from "./alert-once";
import { endDuplicateUpgrade } from "./duplicate-upgrade";
import type { PaymentEvent } from "./payment-binding";
import { liveBoundServers } from "./usage-account";

const log = createLogger("billing.rejected-payment");

/** Whether Polar keeps billing the subscription (or does not answer). */
async function stillBilling(
	polar: PolarClient,
	subscriptionId: string
): Promise<boolean> {
	try {
		const live = await polar.subscriptions.get({ id: subscriptionId });
		return RECOVERED_STATUSES.has(live.status) && !live.cancelAtPeriodEnd;
	} catch (error) {
		// Rather one message too many than a payment nobody looks at.
		log.warn("subscription lookup failed", {
			error: errorMessage(error),
			subscriptionId,
		});
		return true;
	}
}

/** Whether something else already takes care of the subscription. */
async function accountedFor(
	server: GameServerDoc,
	subscriptionId: string
): Promise<boolean> {
	return (
		server.billing?.subscriptionId === subscriptionId ||
		server.ownershipTransferSettlement?.oldSubscriptionId === subscriptionId ||
		Boolean(await PendingRevoke.exists({ _id: subscriptionId }).exec()) ||
		(await liveBoundServers(subscriptionId)).length > 0
	);
}

/**
 * A plan payment that does not bind to its server: a second upgrade
 * checkout is refunded and ended; any other one was paid for nothing, so
 * the operators are told (#211), once per subscription however often its
 * events come.
 */
export async function handleRejectedPayment(
	deps: RejectedPaymentDeps,
	server: GameServerDoc,
	input: PaymentEvent
): Promise<void> {
	const { alert, polar } = deps;
	if (await endDuplicateUpgrade(deps, server, input)) {
		return;
	}
	const { subscriptionId } = input;
	if (
		!(alert && polar && subscriptionId) ||
		(await accountedFor(server, subscriptionId)) ||
		!(await stillBilling(polar, subscriptionId))
	) {
		return;
	}
	const serverId = server._id.toString();
	await alertOnce(deps, server, subscriptionId, {
		key: `rejected_payment:${subscriptionId}`,
		message: `Subscription ${subscriptionId} was paid for server ${serverId}, but it does not fit that server, so nothing was started or changed for it. Look at both, then bind the payment by hand or end and refund the subscription at Polar.`,
		title: "Payment without a server",
	});
}
