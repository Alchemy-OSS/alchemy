import type { PolarClient } from "@alchemy/auth/lib/payments";
import { type PolarHttp, PolarHttpError } from "@alchemy/auth/lib/polar-http";
import { CREDITS_METER_EXTERNAL_ID } from "@alchemy/shared/credits";
import { creditPackPolarSlug } from "@alchemy/shared/credits-config";
import type { AutoTopUpPauseReason } from "@alchemy/shared/credits-top-up";
import { z } from "zod";

import { polarCustomerLinks } from "../billing/polar-shared-customer";
import type {
	CreditUsageEvent,
	PackRefund,
	PolarCredits,
	PolarCreditsBalance,
	PolarTopUps,
	TopUpCharge,
	TopUpOrder,
	TopUpOrderRequest,
	TopUpOrderState,
} from "./polar-credits";

/**
 * The Polar side of the credits wallet. Balance, refunds and saved-method
 * orders use Polar's HTTP API (`PolarHttp`), usage events the SDK client,
 * whose `events.ingest` already names a linked account's shared customer
 * (`withSharedCustomerEvents`). An account linked to another product's
 * Polar customer (#53) is named by that customer's id everywhere else too.
 */

/** Order and checkout metadata key marking a credit pack (its value is the pack id). */
export const CREDIT_PACK_METADATA_KEY = "creditPack";

const MeterBalancesSchema = z.object({
	items: z.array(
		z.object({
			balance: z.number(),
			consumed_units: z.number(),
			credited_units: z.number(),
		})
	),
});

const MeterSchema = z.object({ id: z.string() });

const OrderSchema = z.object({ id: z.string(), status: z.string() });

/** A new draft order: `net_amount` is what it charges before tax. */
const DraftOrderSchema = OrderSchema.extend({ net_amount: z.number() });

const RefundsSchema = z.object({
	items: z.array(
		z.object({
			amount: z.number(),
			created_at: z.string(),
			id: z.string(),
			reason: z.string(),
			revoke_benefits: z.boolean(),
			status: z.string(),
		})
	),
});

/** Most refunds Polar lists on one page; one pack never has more. */
const REFUNDS_LIMIT = "100";

/** Polar order statuses after which the customer has paid once. */
const PAID_STATUSES: ReadonlySet<string> = new Set([
	"paid",
	"partially_refunded",
	"refunded",
]);

/** Statuses that say this order can never be charged as it is. */
const REFUSED_STATUSES: ReadonlySet<number> = new Set([400, 402, 404, 422]);

function orderStateOf(status: string): TopUpOrderState {
	if (PAID_STATUSES.has(status)) {
		return "paid";
	}
	return status === "draft" || status === "void" ? status : "pending";
}

/** Why Polar refused, or null when the answer does not say (unclear: throw). */
function refusalOf(error: unknown): AutoTopUpPauseReason | null {
	if (!(error instanceof PolarHttpError)) {
		return null;
	}
	if (error.statusCode === 403) {
		return "not_enabled_by_polar";
	}
	return REFUSED_STATUSES.has(error.statusCode) ? "payment_failed" : null;
}

type CustomerRef = { customer_id: string } | { external_customer_id: string };

async function customerRef(accountId: string): Promise<CustomerRef> {
	const customerId = await polarCustomerLinks().customerIdOf(accountId);
	return customerId
		? { customer_id: customerId }
		: { external_customer_id: accountId };
}

export interface PolarCreditsAdapterOptions {
	events: Pick<PolarClient["events"], "ingest">;
	http: Pick<PolarHttp, "request">;
}

export class PolarCreditsAdapter implements PolarCredits {
	private readonly options: PolarCreditsAdapterOptions;
	/** Polar's own id of the `credits` meter; it never changes. */
	private meterId: string | null = null;

	constructor(options: PolarCreditsAdapterOptions) {
		this.options = options;
	}

	async readBalance(accountId: string): Promise<PolarCreditsBalance> {
		const page = await this.options.http.request({
			method: "GET",
			path: "/v1/customer-meters/",
			query: {
				...(await customerRef(accountId)),
				external_meter_id: CREDITS_METER_EXTERNAL_ID,
				limit: "1",
			},
			response: MeterBalancesSchema,
		});
		const [meter] = page.items;
		return {
			balance: meter?.balance ?? 0,
			consumedUnits: meter?.consumed_units ?? 0,
			creditedUnits: meter?.credited_units ?? 0,
		};
	}

	async ingestCharges(events: readonly CreditUsageEvent[]): Promise<void> {
		if (events.length > 0) {
			await this.options.events.ingest({ events: [...events] });
		}
	}

	/**
	 * Polar answers a repeat of the same `external_id` and request with the
	 * first grant, so a retry never credits twice. It takes customer and meter
	 * both by Polar id or both by external id, never one of each.
	 */
	async creditRefund(
		accountId: string,
		units: number,
		externalId: string
	): Promise<void> {
		const customer = await customerRef(accountId);
		const meter =
			"customer_id" in customer
				? { meter_id: await this.creditsMeterId() }
				: { external_meter_id: CREDITS_METER_EXTERNAL_ID };
		await this.options.http.request({
			body: {
				...customer,
				...meter,
				external_id: externalId,
				rollover: true,
				units,
			},
			method: "POST",
			path: "/v1/customer-meters/credits",
			response: z.unknown(),
		});
	}

	async packRefunds(orderId: string): Promise<PackRefund[]> {
		const page = await this.options.http.request({
			method: "GET",
			path: "/v1/refunds/",
			query: { limit: REFUNDS_LIMIT, order_id: orderId },
			response: RefundsSchema,
		});
		return page.items
			.filter((refund) => refund.status === "succeeded")
			.map((refund) => ({
				amountCents: refund.amount,
				at: new Date(refund.created_at),
				// Polar revokes the benefits itself when it heads off a dispute.
				creditsRevoked:
					refund.revoke_benefits || refund.reason === "dispute_prevention",
				id: refund.id,
			}));
	}

	private async creditsMeterId(): Promise<string> {
		if (!this.meterId) {
			const meter = await this.options.http.request({
				method: "GET",
				path: `/v1/meters/external/${CREDITS_METER_EXTERNAL_ID}`,
				response: MeterSchema,
			});
			this.meterId = meter.id;
		}
		return this.meterId;
	}
}

export interface PolarTopUpsAdapterOptions {
	http: Pick<PolarHttp, "request">;
	/** `POLAR_PRODUCTS`: slug to Polar product id. */
	products: Readonly<Record<string, string>>;
}

export class PolarTopUpsAdapter implements PolarTopUps {
	private readonly options: PolarTopUpsAdapterOptions;

	constructor(options: PolarTopUpsAdapterOptions) {
		this.options = options;
	}

	async createOrder(request: TopUpOrderRequest): Promise<TopUpOrder> {
		const productId =
			this.options.products[creditPackPolarSlug(request.packId)];
		if (!productId) {
			return { reason: "payment_failed", status: "refused" };
		}
		try {
			const order = await this.options.http.request({
				body: {
					...(await customerRef(request.accountId)),
					metadata: {
						autoTopUp: request.attemptId,
						[CREDIT_PACK_METADATA_KEY]: request.packId,
					},
					product_id: productId,
				},
				method: "POST",
				path: "/v1/orders/",
				response: DraftOrderSchema,
			});
			if (order.net_amount > request.priceCents) {
				// Never charge more than the customer agreed to; the draft stays unpaid.
				return { reason: "pack_problem", status: "refused" };
			}
			return { orderId: order.id, status: "created" };
		} catch (error) {
			return { reason: refusalOrThrow(error), status: "refused" };
		}
	}

	async chargeOrder(orderId: string): Promise<TopUpCharge> {
		try {
			const order = await this.options.http.request({
				body: {},
				method: "POST",
				path: `/v1/orders/${encodeURIComponent(orderId)}/finalize`,
				response: OrderSchema,
			});
			return { status: PAID_STATUSES.has(order.status) ? "paid" : "pending" };
		} catch (error) {
			if (error instanceof PolarHttpError && error.statusCode === 412) {
				// No longer a draft: an earlier call got through.
				return chargeOf(await this.orderState(orderId));
			}
			return { reason: refusalOrThrow(error), status: "refused" };
		}
	}

	async orderState(orderId: string): Promise<TopUpOrderState> {
		const order = await this.options.http.request({
			method: "GET",
			path: `/v1/orders/${encodeURIComponent(orderId)}`,
			response: OrderSchema,
		});
		return orderStateOf(order.status);
	}
}

function refusalOrThrow(error: unknown): AutoTopUpPauseReason {
	const reason = refusalOf(error);
	if (!reason) {
		throw error;
	}
	return reason;
}

function chargeOf(state: TopUpOrderState): TopUpCharge {
	if (state === "void") {
		return { reason: "payment_failed", status: "refused" };
	}
	return { status: state === "paid" ? "paid" : "pending" };
}
