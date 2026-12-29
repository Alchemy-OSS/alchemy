import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { UpgradeCheckout } from "@alchemy/db/models/game-server-billing";

import { createLogger } from "../lib/logger";
import { payerMatches } from "./partner-checkout";

/**
 * How a Polar payment event binds to a server record: the fields it
 * carries, the check that it belongs to the server (`verifyBinding`) and
 * the Polar ids it records once it does (`paymentBindingFields`).
 */

const log = createLogger("billing");

/** Fields of an order/subscription webhook used to bind a payment to a server. */
export interface PaymentEvent {
	/** The checkout metadata marks the Static IP add-on (`STATIC_IP_METADATA`). */
	addon?: boolean;
	checkoutId?: string | null;
	currentPeriodEnd?: Date | null;
	customerId?: string | null;
	/** Polar customer `externalId` (our user id, set at checkout creation). */
	externalCustomerId?: string | null;
	productId?: string | null;
	serverId: string | null;
	subscriptionId?: string | null;
}

/** How `verifyBinding` judged a payment event. */
export type BindingVerdict = "ok" | "product_mismatch" | "rejected";

/** The Polar ids and period end a paid event binds to its server record. */
export function paymentBindingFields(
	input: PaymentEvent
): Record<string, unknown> {
	const fields: [string, unknown][] = [
		["billing.subscriptionId", input.subscriptionId],
		["billing.polarCustomerId", input.customerId],
		["billing.checkoutId", input.checkoutId],
		["billing.currentPeriodEnd", input.currentPeriodEnd],
	];
	return Object.fromEntries(fields.filter(([, value]) => Boolean(value)));
}

/**
 * #89: the open trial-upgrade checkout of the server with this id
 * (`billing.upgradeCheckouts`), or null.
 */
export function listedUpgradeCheckout(
	server: Pick<GameServerDoc, "billing">,
	checkoutId: string | null | undefined
): UpgradeCheckout | null {
	if (!checkoutId) {
		return null;
	}
	const listed = server.billing?.upgradeCheckouts ?? [];
	return listed.find((each) => each.checkoutId === checkoutId) ?? null;
}

/**
 * Check that a payment event really belongs to this server: the product must
 * be one of `expected` (the server's plan products), the paying customer its
 * owner (for a server sold by a partner: `payerMatches`), and the
 * subscription/checkout the ones recorded for it (any open
 * trial-upgrade checkout counts as recorded, #89). Metadata alone never binds. `product_mismatch`: everything fits but the product, on
 * the subscription already recorded for the server (`resolveProductMismatch`).
 */
export function verifyBinding(
	server: GameServerDoc,
	ev: PaymentEvent,
	expected: readonly string[]
): BindingVerdict {
	const recordedSub = server.billing?.subscriptionId ?? null;
	const recordedCheckout = server.billing?.checkoutId ?? null;
	const productMatches = Boolean(
		ev.productId && expected.includes(ev.productId)
	);
	const ownerMatches = payerMatches(server, ev);
	if (
		!productMatches &&
		ownerMatches &&
		recordedSub !== null &&
		ev.subscriptionId === recordedSub
	) {
		return "product_mismatch";
	}
	let reason: string | null = null;
	if (!productMatches) {
		reason = "product does not match the server's plan";
	} else if (!ownerMatches) {
		reason = "customer is not the server owner";
	} else if (
		recordedSub &&
		ev.subscriptionId &&
		recordedSub !== ev.subscriptionId
	) {
		reason = "subscription does not match";
	} else if (
		recordedCheckout &&
		ev.checkoutId &&
		recordedCheckout !== ev.checkoutId &&
		!listedUpgradeCheckout(server, ev.checkoutId)
	) {
		reason = "checkout does not match";
	}
	if (reason) {
		log.warn("billing event does not match server", {
			checkoutId: ev.checkoutId,
			productId: ev.productId,
			reason,
			serverId: server._id.toString(),
			subscriptionId: ev.subscriptionId,
		});
		return "rejected";
	}
	return "ok";
}
