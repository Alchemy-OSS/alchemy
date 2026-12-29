import type { PolarWebhookHandlers } from "@alchemy/auth";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import {
	type CreditPack,
	type CreditsConfig,
	creditPackPolarSlug,
} from "@alchemy/shared/credits-config";
import type {
	CreditCheckoutResponse,
	CreditPacksResponse,
} from "@alchemy/shared/credits-top-up";

import {
	assertAccountPaid,
	type UnpaidInvoicePort,
} from "../billing/account-unpaid";
import {
	checkoutCustomer,
	type PolarCheckoutUser,
} from "../billing/polar-shared-customer";
import { ApiHttpError, conflict } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import { creditPackUnavailable } from "./errors";
import type { RefundedPack } from "./pack-refunds";
import { CREDIT_PACK_METADATA_KEY } from "./polar-credits-adapter";

const log = createLogger("credits.packs");

type Products = Readonly<Record<string, string>>;

/** The packs with a Polar product here, cheapest first. Others are not offered. */
export function packsWithProduct(
	config: Pick<CreditsConfig, "packs">,
	products: Products
): CreditPack[] {
	return config.packs.filter((pack) =>
		Boolean(products[creditPackPolarSlug(pack.id)])
	);
}

export interface CreditPackSalesOptions {
	billingEnabled: boolean;
	config: Pick<CreditsConfig, "packs">;
	invoices: UnpaidInvoicePort;
	/** Null when Polar is not configured: no pack is offered. */
	polar: { checkouts: Pick<PolarClient["checkouts"], "create"> } | null;
	products: Products;
	/** Page the customer returns to after paying. */
	successUrl: string;
}

/** Credit packs: which are on sale, and their Polar checkout. */
export class CreditPackSales {
	private readonly options: CreditPackSalesOptions;

	constructor(options: CreditPackSalesOptions) {
		this.options = options;
	}

	/** The packs a customer can buy here, cheapest first. */
	offered(): CreditPack[] {
		const { billingEnabled, config, polar, products } = this.options;
		return billingEnabled && polar ? packsWithProduct(config, products) : [];
	}

	list(): CreditPacksResponse {
		return {
			packs: this.offered().map(({ credits, id, priceCents }) => ({
				credits,
				id,
				priceCents,
			})),
		};
	}

	/** Open Polar's checkout of one pack. Paying it credits the meter once. */
	async checkout(
		user: PolarCheckoutUser,
		packId: string
	): Promise<CreditCheckoutResponse> {
		const { billingEnabled, invoices, polar, products, successUrl } =
			this.options;
		if (!billingEnabled) {
			throw conflict("Billing is disabled", "billing_disabled");
		}
		const pack = this.offered().find((offer) => offer.id === packId);
		const productId = pack && products[creditPackPolarSlug(pack.id)];
		if (!(polar && productId)) {
			throw creditPackUnavailable();
		}
		await assertAccountPaid(invoices, user.id);
		try {
			const checkout = await polar.checkouts.create({
				...(await checkoutCustomer(user)),
				metadata: { [CREDIT_PACK_METADATA_KEY]: packId },
				products: [productId],
				successUrl,
			});
			return { checkoutUrl: checkout.url };
		} catch (error) {
			log.error("credit pack checkout failed", {
				accountId: user.id,
				error: errorMessage(error),
				packId,
			});
			throw new ApiHttpError(
				502,
				"checkout_failed",
				"Could not create the checkout. Please try again."
			);
		}
	}
}

/** The credit packs in `POLAR_PRODUCTS` by their Polar product id. */
export function creditPacksByProduct(
	config: Pick<CreditsConfig, "packs">,
	products: Products
): ReadonlyMap<string, CreditPack> {
	return new Map(
		packsWithProduct(config, products).map((pack) => [
			products[creditPackPolarSlug(pack.id)] as string,
			pack,
		])
	);
}

export interface CreditPackWebhookOptions {
	/** Packs by Polar product id. */
	packs: ReadonlyMap<string, CreditPack>;
	/** Read the account's balance from Polar again. */
	refresh: (accountId: string) => Promise<unknown>;
	/** Take back the credits of a refunded pack; a failure must throw. */
	takeBack: (refunded: RefundedPack) => Promise<void>;
}

/**
 * A paid credit pack: Polar has credited the meter itself, so this only
 * reads the new balance right away. A refunded one takes its credits back;
 * when that fails it throws, so Polar sends the webhook again. The order
 * belongs to no server, so the other handlers never see it. Wrap inside
 * `withSharedCustomers`.
 */
export function withCreditPackWebhooks(
	handlers: PolarWebhookHandlers,
	options: CreditPackWebhookOptions
): PolarWebhookHandlers {
	const packOf = (productId: string | null) =>
		productId ? options.packs.get(productId) : undefined;
	return {
		...handlers,
		onOrderPaid: async (payload) => {
			const order = payload.data;
			if (!packOf(order.productId)) {
				await handlers.onOrderPaid?.(payload);
				return;
			}
			const accountId = order.customer.externalId;
			if (accountId) {
				await options.refresh(accountId);
			}
		},
		onOrderRefunded: async (payload) => {
			const order = payload.data;
			const pack = packOf(order.productId);
			if (!pack) {
				await handlers.onOrderRefunded?.(payload);
				return;
			}
			const accountId = order.customer.externalId;
			if (accountId) {
				await options.takeBack({
					accountId,
					credits: pack.credits,
					netCents: order.netAmount,
					orderId: order.id,
				});
			}
		},
	};
}
