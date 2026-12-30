import type { PolarClient } from "@alchemy/auth/lib/payments";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import {
	EXTRA_MEMORY_PRODUCT_SLUG,
	EXTRA_SERVERS_ADDON_ID,
	extraServerProductSlug,
	type PlanAddonId,
} from "@alchemy/shared/plan-addons";
import { getPlan } from "@alchemy/shared/plans";

import { ApiHttpError, conflict, serviceUnavailable } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import type { AppDeps } from "../types";
import { assertAccountPaid, type UnpaidInvoicePort } from "./account-unpaid";
import { addonSuccessUrl } from "./checkout-url";
import { checkoutCustomer } from "./polar-shared-customer";
import { revokeLater } from "./revoke-outbox";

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
	 * End a subscription with its period: Polar still sends its last invoice,
	 * with the changes that wait for it.
	 */
	close: (subscriptionId: string) => Promise<void>;
	/**
	 * End an add-on subscription now (its last unit was removed), then refund
	 * `refundCents` of its last payment. Throws only when the subscription
	 * could not be ended, so nothing was changed. Returns whether the refund
	 * went through: staff send a failed one by hand.
	 */
	end: (subscriptionId: string, refundCents: number) => Promise<boolean>;
	/** Refund part of the last payment; false when it did not go through. */
	refund: (subscriptionId: string, cents: number) => Promise<boolean>;
	/**
	 * Move a subscription to `seats` seats; Polar prorates the difference.
	 * Refused (409) for one that is set to end (#235), unless `removing` it.
	 */
	setSeats: (
		subscriptionId: string,
		seats: number,
		options?: { removing?: boolean }
	) => Promise<void>;
}

/** An add-on subscription as Polar has it now. */
export interface PlanAddonSubscription {
	/** Set to end with its period. */
	ending: boolean;
	periodEnd: Date | null;
	productId: string;
	/** One seat is one unit; null when Polar names none. */
	seats: number | null;
	status: string;
}

/** What the webhooks of the plan add-ons need from the payment provider. */
export interface PlanAddonSubscriptions {
	/** End a subscription with its period, after its last invoice. */
	close: (subscriptionId: string) => Promise<void>;
	/** The subscription as it is now. */
	current: (subscriptionId: string) => Promise<PlanAddonSubscription>;
	/** Refund a payment that can buy nothing, and end its subscription. */
	giveBack: (orderId: string, subscriptionId: string) => Promise<void>;
	/** The product that sells the add-on to this server; null when none does. */
	productFor: (
		addonId: PlanAddonId,
		server: Pick<GameServerDoc, "location" | "planId">
	) => string | null;
	/** Whether the product is one the platform sells (`POLAR_PRODUCTS`). */
	sells: (productId: string) => boolean;
	/** End a subscription without a refund. */
	stop: (subscriptionId: string) => Promise<void>;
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

function productSlug(
	addonId: PlanAddonId,
	server: Pick<GameServerDoc, "location" | "planId">
): string {
	const plan = getPlan(server.planId);
	return addonId === EXTRA_SERVERS_ADDON_ID && plan
		? extraServerProductSlug(plan, server.location)
		: EXTRA_MEMORY_PRODUCT_SLUG;
}

/** Polar-backed {@link PlanAddonPayments} and {@link PlanAddonSubscriptions}. */
export class PolarPlanAddonPayments
	implements PlanAddonPayments, PlanAddonSubscriptions
{
	private readonly options: PolarPlanAddonOptions;

	constructor(options: PolarPlanAddonOptions) {
		this.options = options;
	}

	private productId(
		addonId: PlanAddonId,
		server: Pick<GameServerDoc, "location" | "planId">
	): string {
		const id = this.productFor(addonId, server);
		if (!id) {
			throw serviceUnavailable(
				`No Polar product is configured for "${productSlug(addonId, server)}" (POLAR_PRODUCTS)`,
				"billing_not_configured"
			);
		}
		return id;
	}

	productFor(
		addonId: PlanAddonId,
		server: Pick<GameServerDoc, "location" | "planId">
	): string | null {
		if (addonId === EXTRA_SERVERS_ADDON_ID && !getPlan(server.planId)) {
			return null;
		}
		return this.options.products[productSlug(addonId, server)] || null;
	}

	sells(productId: string): boolean {
		return Object.values(this.options.products).includes(productId);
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
				...(await checkoutCustomer(user)),
				maxSeats: quantity,
				metadata: { [PLAN_ADDON_METADATA_KEY]: addonId, serverId },
				minSeats: quantity,
				products: [productId],
				seats: quantity,
				successUrl: addonSuccessUrl(this.options.successUrl, serverId, addonId),
			});
			return { id: checkout.id, url: checkout.url };
		} catch (error) {
			throw failed("plan add-on checkout failed", error, { addonId, serverId });
		}
	}

	private async assertNotEnding(subscriptionId: string): Promise<void> {
		let ending: boolean;
		try {
			({ ending } = await this.current(subscriptionId));
		} catch (error) {
			throw failed("plan add-on lookup failed", error, { subscriptionId });
		}
		if (ending) {
			throw conflict(
				"This add-on is set to end. Resume it in the billing portal first, then change it",
				"plan_addon_ending"
			);
		}
	}

	async setSeats(
		subscriptionId: string,
		seats: number,
		options: { removing?: boolean } = {}
	): Promise<void> {
		if (!options.removing) {
			await this.assertNotEnding(subscriptionId);
		}
		try {
			await this.options.polar.subscriptions.update({
				id: subscriptionId,
				subscriptionUpdate: { prorationBehavior: "prorate", seats },
			});
		} catch (error) {
			throw failed("plan add-on seat change failed", error, { subscriptionId });
		}
	}

	async close(subscriptionId: string): Promise<void> {
		try {
			await this.options.polar.subscriptions.update({
				id: subscriptionId,
				subscriptionUpdate: { cancelAtPeriodEnd: true },
			});
		} catch (error) {
			throw failed("plan add-on close failed", error, { subscriptionId });
		}
	}

	async end(subscriptionId: string, refundCents: number): Promise<boolean> {
		let repeated: boolean;
		try {
			const live = await this.current(subscriptionId);
			repeated = live.status === "canceled";
			if (!repeated) {
				await this.stop(subscriptionId);
			}
		} catch (error) {
			throw failed("plan add-on end failed", error, { subscriptionId });
		}
		return await this.refundLast(subscriptionId, refundCents, repeated);
	}

	refund(subscriptionId: string, cents: number): Promise<boolean> {
		return this.refundLast(subscriptionId, cents, false);
	}

	/** `repeated`: an earlier try may have refunded already; never twice. */
	private async refundLast(
		subscriptionId: string,
		cents: number,
		repeated: boolean
	): Promise<boolean> {
		if (cents <= 0) {
			return true;
		}
		const { polar } = this.options;
		try {
			const page = await polar.orders.list({ limit: 1, subscriptionId });
			const [order] = page.result.items;
			if (!order || (repeated && order.refundedAmount > 0)) {
				return true;
			}
			const amount = Math.min(cents, order.netAmount - order.refundedAmount);
			if (amount > 0) {
				await polar.refunds.create({
					amount,
					comment: "Unused part of the period of a removed plan add-on",
					orderId: order.id,
					reason: "customer_request",
					revokeBenefits: false,
				});
			}
			return true;
		} catch (error) {
			log.error("plan add-on refund failed: refund this part by hand", {
				cents,
				error: errorMessage(error),
				subscriptionId,
			});
			return false;
		}
	}

	async current(subscriptionId: string): Promise<PlanAddonSubscription> {
		const live = await this.options.polar.subscriptions.get({
			id: subscriptionId,
		});
		return {
			ending: live.cancelAtPeriodEnd,
			periodEnd: live.currentPeriodEnd ?? null,
			productId: live.productId,
			seats: live.seats ?? null,
			status: live.status,
		};
	}

	async stop(subscriptionId: string): Promise<void> {
		const { polar } = this.options;
		try {
			await polar.subscriptions.revoke({ id: subscriptionId });
		} catch (error) {
			// Ended already (a repeated webhook): nothing left to do.
			const live = await polar.subscriptions.get({ id: subscriptionId });
			if (live.status !== "canceled") {
				throw error;
			}
		}
	}

	async giveBack(orderId: string, subscriptionId: string): Promise<void> {
		const { polar } = this.options;
		try {
			const order = await polar.orders.get({ id: orderId });
			const amount = order.netAmount - order.refundedAmount;
			if (amount > 0) {
				await polar.refunds.create({
					amount,
					comment: "A plan add-on that could not be added to a server",
					orderId,
					reason: "customer_request",
					revokeBenefits: false,
				});
			}
		} catch (error) {
			// Still ended below, so it is never charged again; staff refund it.
			log.error("plan add-on refund failed: refund this order by hand", {
				error: errorMessage(error),
				orderId,
				subscriptionId,
			});
		}
		await this.stop(subscriptionId);
	}
}

/** The payments of the plan add-ons (null without Polar). */
export function planAddonPayments(
	deps: Pick<AppDeps, "billing" | "config">
): PolarPlanAddonPayments | null {
	const { polar } = deps.billing;
	return polar
		? new PolarPlanAddonPayments({
				invoices: deps.billing.unpaid.invoices,
				polar,
				products: deps.config.polarProducts,
				successUrl: deps.config.polarSuccessUrl,
			})
		: null;
}

/**
 * End an add-on subscription without a refund (the server is deleted). With
 * `owes`, changes wait for its last invoice: it ends with its period, so
 * that invoice is still sent. A failure is retried later.
 */
export async function endAddonSubscription(
	polar: PolarClient | null,
	input: {
		owes: boolean;
		serverId: string;
		subscriptionId: string | null | undefined;
	}
): Promise<void> {
	const { owes, serverId, subscriptionId } = input;
	if (!(polar && subscriptionId)) {
		return;
	}
	try {
		if (owes) {
			await polar.subscriptions.update({
				id: subscriptionId,
				subscriptionUpdate: { cancelAtPeriodEnd: true },
			});
		} else {
			await polar.subscriptions.revoke({ id: subscriptionId });
		}
	} catch (error) {
		await revokeLater("plan add-on subscription revoke failed", {
			error,
			serverId,
			subscriptionId,
		});
	}
}
