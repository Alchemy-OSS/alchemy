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
import type { AppDeps } from "../types";
import { assertAccountPaid, type UnpaidInvoicePort } from "./account-unpaid";
import { checkoutCustomer } from "./polar-shared-customer";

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

/** An add-on subscription as Polar has it now. */
export interface PlanAddonSubscription {
	periodEnd: Date | null;
	productId: string;
	/** One seat is one unit; null when Polar names none. */
	seats: number | null;
	status: string;
}

/** What the webhooks of the plan add-ons need from the payment provider. */
export interface PlanAddonSubscriptions {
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
				successUrl: this.options.successUrl,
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

	async current(subscriptionId: string): Promise<PlanAddonSubscription> {
		const live = await this.options.polar.subscriptions.get({
			id: subscriptionId,
		});
		return {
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
