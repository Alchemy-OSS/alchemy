import type { PolarClient } from "@alchemy/auth/lib/payments";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import {
	PLAN_STORAGE_ADDON_ID,
	PLAN_STORAGE_PRODUCT_SLUG,
} from "@alchemy/shared/plan-storage";

import { ApiHttpError, serviceUnavailable } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import type { AppDeps } from "../types";
import { assertAccountPaid, type UnpaidInvoicePort } from "./account-unpaid";
import { addonSuccessUrl } from "./checkout-url";
import { PLAN_ADDON_METADATA_KEY } from "./plan-addon-polar";
import { checkoutCustomer } from "./polar-shared-customer";

const log = createLogger("plan-storage-polar");

/** A storage subscription as Polar has it now. */
export interface PlanStorageSubscription {
	/** Set to end with its period: Polar takes no seat change then. */
	ending: boolean;
	periodEnd: Date | null;
	/** One seat is one GB; null when Polar names none. */
	seats: number | null;
	status: string;
}

/** What extra storage needs from the payment provider (a fake in tests). */
export interface PlanStoragePayments {
	/** Refuses (402) while the account has an unpaid invoice. */
	assertCanBuy: (userId: string) => Promise<void>;
	/** Checkout of the first `gb` GB. */
	checkout: (input: {
		gb: number;
		server: Pick<GameServerDoc, "_id">;
		user: { email: string; id: string; name?: string | null };
	}) => Promise<{ id: string; url: string }>;
	/** The subscription as it is now. */
	current: (subscriptionId: string) => Promise<PlanStorageSubscription>;
	/** End a subscription without a refund. */
	end: (subscriptionId: string) => Promise<void>;
	/** Refund a payment that can buy nothing, and end its subscription. */
	giveBack: (orderId: string, subscriptionId: string) => Promise<void>;
	/** Raise a subscription to `gb` GB; returns only once that is paid. */
	raise: (subscriptionId: string, gb: number) => Promise<void>;
}

interface PolarPlanStorageOptions {
	invoices: UnpaidInvoicePort;
	polar: PolarClient;
	products: Readonly<Record<string, string>>;
	successUrl: string;
}

/** Polar-backed {@link PlanStoragePayments}. */
export class PolarPlanStoragePayments implements PlanStoragePayments {
	private readonly options: PolarPlanStorageOptions;

	constructor(options: PolarPlanStorageOptions) {
		this.options = options;
	}

	assertCanBuy(userId: string): Promise<void> {
		return assertAccountPaid(this.options.invoices, userId);
	}

	async checkout(input: Parameters<PlanStoragePayments["checkout"]>[0]) {
		const productId = this.options.products[PLAN_STORAGE_PRODUCT_SLUG];
		if (!productId) {
			throw serviceUnavailable(
				`No Polar product is configured for "${PLAN_STORAGE_PRODUCT_SLUG}" (POLAR_PRODUCTS)`,
				"billing_not_configured"
			);
		}
		const serverId = input.server._id.toString();
		try {
			const checkout = await this.options.polar.checkouts.create({
				...(await checkoutCustomer(input.user)),
				metadata: {
					[PLAN_ADDON_METADATA_KEY]: PLAN_STORAGE_ADDON_ID,
					serverId,
				},
				products: [productId],
				seats: input.gb,
				successUrl: addonSuccessUrl(
					this.options.successUrl,
					serverId,
					PLAN_STORAGE_ADDON_ID
				),
			});
			return { id: checkout.id, url: checkout.url };
		} catch (error) {
			log.error("extra storage checkout failed", {
				error: errorMessage(error),
				serverId,
			});
			throw new ApiHttpError(
				502,
				"billing_failed",
				"The checkout could not be opened. Nothing was charged; please try again."
			);
		}
	}

	async current(subscriptionId: string): Promise<PlanStorageSubscription> {
		const live = await this.options.polar.subscriptions.get({
			id: subscriptionId,
		});
		return {
			ending: live.cancelAtPeriodEnd,
			periodEnd: live.currentPeriodEnd ?? null,
			seats: live.seats ?? null,
			status: live.status,
		};
	}

	/**
	 * `invoice` charges the difference at once, and Polar changes the seats
	 * only if that payment succeeds. (Extra memory uses `prorate`: it can be
	 * taken away again when the next invoice fails; a disk cannot.)
	 */
	async raise(subscriptionId: string, gb: number): Promise<void> {
		try {
			await this.options.polar.subscriptions.update({
				id: subscriptionId,
				subscriptionUpdate: { prorationBehavior: "invoice", seats: gb },
			});
		} catch (error) {
			log.error("extra storage charge failed", {
				error: errorMessage(error),
				subscriptionId,
			});
			throw new ApiHttpError(
				502,
				"billing_failed",
				"The payment could not be completed, so no storage was added. If you were charged, the storage is added as soon as the payment is confirmed."
			);
		}
	}

	async end(subscriptionId: string): Promise<void> {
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
					comment: "Extra storage that could not be added to a server",
					orderId,
					reason: "customer_request",
					revokeBenefits: false,
				});
			}
		} catch (error) {
			// Still ended below, so it is never charged again; staff refund it.
			log.error("extra storage refund failed: refund this order by hand", {
				error: errorMessage(error),
				orderId,
				subscriptionId,
			});
		}
		await this.end(subscriptionId);
	}
}

/** The payments of extra storage (null without Polar). */
export function planStoragePayments(
	deps: Pick<AppDeps, "billing" | "config">
): PlanStoragePayments | null {
	const { polar } = deps.billing;
	return polar
		? new PolarPlanStoragePayments({
				invoices: deps.billing.unpaid.invoices,
				polar,
				products: deps.config.polarProducts,
				successUrl: deps.config.polarSuccessUrl,
			})
		: null;
}
