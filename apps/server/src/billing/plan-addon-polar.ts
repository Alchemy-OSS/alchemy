import type { PolarClient } from "@alchemy/auth/lib/payments";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import {
	EXTRA_MEMORY_PRODUCT_SLUG,
	EXTRA_SERVERS_ADDON_ID,
	extraServerProductSlug,
	type PlanAddonId,
} from "@alchemy/shared/plan-addons";
import { getPlan } from "@alchemy/shared/plans";

import { ApiHttpError, serviceUnavailable } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import { assertAccountPaid, type UnpaidInvoicePort } from "./account-unpaid";

const log = createLogger("plan-addon-polar");

/** Checkout metadata key marking a plan add-on (webhooks route on it). */
export const PLAN_ADDON_METADATA_KEY = "planAddon";

/** What the plan add-ons service needs from the payment provider. */
export interface PlanAddonPayments {
	/**
	 * Refuses (402) a new add-on subscription and more units of an existing
	 * one while the account has an unpaid invoice (security review), before
	 * any money moves. Fewer units never ask.
	 */
	assertCanBuy: (userId: string) => Promise<void>;
	/** Checkout of the first units: `quantity` seats of the add-on's product. */
	checkout: (input: {
		addonId: PlanAddonId;
		quantity: number;
		server: Pick<GameServerDoc, "_id" | "location" | "planId">;
		user: { email: string; id: string; name?: string | null };
	}) => Promise<{ id: string; url: string }>;
	/**
	 * End an add-on subscription (its last unit was removed), refunding
	 * `refundCents` of the last payment first. Throws before ending it
	 * when the refund fails, so nothing is half done.
	 */
	end: (subscriptionId: string, refundCents: number) => Promise<void>;
	/** Move a subscription to `seats` seats; Polar prorates the difference. */
	setSeats: (subscriptionId: string, seats: number) => Promise<void>;
}

function failed(what: string, error: unknown, extra: Record<string, string>) {
	log.error(what, { error: errorMessage(error), ...extra });
	return new ApiHttpError(
		502,
		"billing_failed",
		"The payment provider could not make the change. Nothing was changed; please try again."
	);
}

interface PolarPlanAddonOptions {
	/** The account "unpaid" flag: no more add-on units while it is set. */
	invoices: UnpaidInvoicePort;
	polar: PolarClient;
	products: Record<string, string>;
	successUrl: string;
}

/** Polar-backed {@link PlanAddonPayments}. */
export class PolarPlanAddonPayments implements PlanAddonPayments {
	private readonly options: PolarPlanAddonOptions;

	constructor(options: PolarPlanAddonOptions) {
		this.options = options;
	}

	private productId(
		addonId: PlanAddonId,
		server: Pick<GameServerDoc, "location" | "planId">
	): string {
		const plan = getPlan(server.planId);
		const slug =
			addonId === EXTRA_SERVERS_ADDON_ID && plan
				? extraServerProductSlug(plan, server.location)
				: EXTRA_MEMORY_PRODUCT_SLUG;
		const id = this.options.products[slug];
		if (!id) {
			throw serviceUnavailable(
				`No Polar product is configured for "${slug}" (POLAR_PRODUCTS)`,
				"billing_not_configured"
			);
		}
		return id;
	}

	assertCanBuy(userId: string): Promise<void> {
		return assertAccountPaid(this.options.invoices, userId);
	}

	async checkout(input: Parameters<PlanAddonPayments["checkout"]>[0]) {
		const { addonId, quantity, server, user } = input;
		await this.assertCanBuy(user.id);
		const productId = this.productId(addonId, server);
		const serverId = server._id.toString();
		try {
			const checkout = await this.options.polar.checkouts.create({
				customerEmail: user.email,
				externalCustomerId: user.id,
				metadata: { [PLAN_ADDON_METADATA_KEY]: addonId, serverId },
				products: [productId],
				seats: quantity,
				successUrl: this.options.successUrl,
				...(user.name ? { customerName: user.name } : {}),
			});
			return { id: checkout.id, url: checkout.url };
		} catch (error) {
			throw failed("plan add-on checkout failed", error, { addonId, serverId });
		}
	}

	async setSeats(subscriptionId: string, seats: number): Promise<void> {
		try {
			await this.options.polar.subscriptions.update({
				id: subscriptionId,
				subscriptionUpdate: { prorationBehavior: "prorate", seats },
			});
		} catch (error) {
			throw failed("plan add-on seat change failed", error, { subscriptionId });
		}
	}

	async end(subscriptionId: string, refundCents: number): Promise<void> {
		const { polar } = this.options;
		try {
			if (refundCents > 0) {
				const page = await polar.orders.list({ limit: 1, subscriptionId });
				const [order] = page.result.items;
				if (order) {
					await polar.refunds.create({
						amount: Math.min(refundCents, order.netAmount),
						comment: "Unused part of the period of a removed plan add-on",
						orderId: order.id,
						reason: "customer_request",
						revokeBenefits: false,
					});
				}
			}
			await polar.subscriptions.revoke({ id: subscriptionId });
		} catch (error) {
			throw failed("plan add-on end failed", error, { subscriptionId });
		}
	}
}

/** Revoke an add-on subscription without a refund (the server is deleted). */
export async function revokeAddonSubscription(
	polar: PolarClient | null,
	subscriptionId: string | null | undefined
): Promise<void> {
	if (!(polar && subscriptionId)) {
		return;
	}
	try {
		await polar.subscriptions.revoke({ id: subscriptionId });
	} catch (error) {
		log.error("plan add-on subscription revoke failed", {
			error: errorMessage(error),
			subscriptionId,
		});
	}
}
