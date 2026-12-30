import type { PolarClient } from "@alchemy/auth/lib/payments";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { GameServerPartner } from "@alchemy/db/models/game-server-partner";

import { ApiHttpError, conflict } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import { withServerId } from "./checkout-url";
import { isNotFound } from "./polar-own-customer";
import { providerSilent } from "./provider-error";

/**
 * Servers a platform sells to its own customers (#105). The platform's
 * account owns the server, an outside customer pays for it at Polar, so the
 * payer is never the owner: what ties the payment to the server is the
 * checkout the API made for it, and later the subscription that checkout
 * started.
 */

const log = createLogger("billing.partner");

interface PartnerSold {
	partner?: GameServerPartner | null;
}

/** Subscription statuses that never come back. */
const ENDED_STATUSES: ReadonlySet<string> = new Set([
	"canceled",
	"incomplete_expired",
	"unpaid",
]);

/**
 * The customer and return addresses of a partner server's checkout; null
 * for every other server. No `externalCustomerId`: the customer has no
 * Alchemy account.
 */
export function partnerCheckout(
	{ partner }: PartnerSold,
	serverId: string
): { customerEmail: string; returnUrl: string; successUrl: string } | null {
	if (!partner) {
		return null;
	}
	return {
		customerEmail: partner.customerEmail,
		returnUrl: partner.cancelUrl,
		successUrl: withServerId(partner.successUrl, serverId),
	};
}

/**
 * Whether the payer of an event may pay for the server. Normally that is
 * its owner. For a partner server the event has to carry the subscription
 * recorded for the server (from the same Polar customer), or, before the
 * first payment, the checkout the API made for it. Both ids are Polar's, so
 * metadata alone never binds a payment here either.
 */
export function payerMatches(
	server: Pick<GameServerDoc, "billing" | "userId"> & PartnerSold,
	ev: {
		checkoutId?: string | null;
		customerId?: string | null;
		externalCustomerId?: string | null;
		subscriptionId?: string | null;
	}
): boolean {
	if (!server.partner) {
		return ev.externalCustomerId === server.userId.toString();
	}
	const { billing } = server;
	if (billing?.subscriptionId) {
		const customerId = billing.polarCustomerId;
		const sameCustomer =
			!(customerId && ev.customerId) || customerId === ev.customerId;
		return sameCustomer && ev.subscriptionId === billing.subscriptionId;
	}
	const checkoutId = billing?.checkoutId;
	return Boolean(checkoutId) && ev.checkoutId === checkoutId;
}

/**
 * A recorded checkout Polar could not look up may be open or paid already. A
 * second one could charge the customer twice, and only the newest binds to
 * the server, so there is none until Polar answers (#211). One Polar no
 * longer knows is replaced, except for a server a partner sold.
 */
export function assertCheckoutReplaceable(
	server: PartnerSold,
	checkoutId: string,
	error: unknown
): void {
	const replaceable = !server.partner && isNotFound(error);
	log.warn("checkout lookup failed", {
		checkoutId,
		error: errorMessage(error),
		replaceable,
	});
	if (!replaceable) {
		throw providerSilent();
	}
}

/** Why the plan of a server that was sold to an outside customer stays. */
export const PARTNER_PLAN_FIXED =
	"This server was sold to a customer, who pays for its plan, so the plan cannot be changed";

/** Refuse a change that would alter what the outside customer pays for. */
export function assertNotPartnerSold(
	server: PartnerSold,
	message: string
): void {
	if (server.partner) {
		throw conflict(message, "partner_server");
	}
}

export interface PartnerRenewal {
	cancelAtPeriodEnd: boolean;
	currentPeriodEnd: string | null;
}

/**
 * Cancel (at the end of the paid period) or resume the customer's
 * subscription. Safe to repeat. Polar's webhooks update the server and its
 * activity log, as for a change in the customer portal.
 */
export async function setPartnerRenewal(
	polar: PolarClient | null,
	server: Pick<GameServerDoc, "_id" | "billing">,
	cancelAtPeriodEnd: boolean
): Promise<PartnerRenewal> {
	const subscriptionId = server.billing?.subscriptionId;
	if (!(polar && subscriptionId)) {
		throw conflict("Nobody has paid for this server yet", "invalid_state");
	}
	try {
		const live = await polar.subscriptions.get({ id: subscriptionId });
		if (ENDED_STATUSES.has(live.status)) {
			throw conflict("This subscription has ended", "subscription_ended");
		}
		if (live.cancelAtPeriodEnd !== cancelAtPeriodEnd) {
			await polar.subscriptions.update({
				id: subscriptionId,
				subscriptionUpdate: { cancelAtPeriodEnd },
			});
		}
		const end = live.currentPeriodEnd;
		return {
			cancelAtPeriodEnd,
			currentPeriodEnd: end ? new Date(end).toISOString() : null,
		};
	} catch (error) {
		if (error instanceof ApiHttpError) {
			throw error;
		}
		log.error("partner subscription change failed", {
			cancelAtPeriodEnd,
			error: errorMessage(error),
			serverId: server._id.toString(),
			subscriptionId,
		});
		throw new ApiHttpError(
			502,
			"billing_failed",
			"The payment provider did not accept the change. Please try again."
		);
	}
}
