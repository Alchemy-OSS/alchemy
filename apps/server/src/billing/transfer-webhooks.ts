import type { PolarWebhookHandlers } from "@alchemy/auth";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { isObjectIdString } from "@alchemy/db/ids";
import { GameServer } from "@alchemy/db/models/game-server.model";

import { createLogger } from "../lib/logger";
import { logActivity } from "../services/activity";
import type { AppDeps } from "../types";
import { TRANSFER_METADATA_KIND } from "./transfer-checkout";
import {
	revokeSubscription,
	settleTransfer,
	switchPaidOwner,
} from "./transfer-settlement";
import { boundServer } from "./usage-account";

const log = createLogger("transfer-webhooks");

type Metadata = Record<string, unknown> | null | undefined;

/** A payment webhook of a transfer checkout (`metadata.kind = "transfer"`). */
export interface TransferPaymentEvent {
	checkoutId: string | null;
	currentPeriodEnd: Date | null;
	customerId: string | null;
	externalCustomerId: string | null;
	/** The paid order of an `order.paid` event (refunded first if orphaned). */
	order?: { id: string; netAmount: number; refundedAmount?: number } | null;
	serverId: string | null;
	subscriptionId: string | null;
	transferId: string | null;
}

function stringOf(key: string, ...sources: Metadata[]): string | null {
	for (const metadata of sources) {
		const value = metadata?.[key];
		if (typeof value === "string" && value.length > 0) {
			return value;
		}
	}
	return null;
}

/** Whether webhook metadata marks a transfer payment. */
export function isTransferPayment(...sources: Metadata[]): boolean {
	return stringOf("kind", ...sources) === TRANSFER_METADATA_KIND;
}

/**
 * What a transfer payment does (pure, for the tests):
 * - `settle`: the server already moved with this checkout; end the old
 *   owner's billing again (a retry), then the normal handling.
 * - `pass`: the subscription pays for a server already (a renewal of the
 *   new owner's subscription, a replay): the normal handling.
 * - `switch`: the payment of the pending transfer, by its target.
 * - `refund`: no server is paid by it (canceled, expired, replaced or
 *   paid by someone else): refund it and end it.
 */
export function transferPaymentAction(input: {
	bound: boolean;
	event: Pick<
		TransferPaymentEvent,
		"checkoutId" | "externalCustomerId" | "subscriptionId" | "transferId"
	>;
	settlementCheckoutId: string | null;
	transfer: {
		checkoutId?: string | null;
		id?: string;
		status?: string;
		toUserId: string;
	} | null;
}): "pass" | "refund" | "settle" | "switch" {
	const { event, transfer } = input;
	if (event.checkoutId && input.settlementCheckoutId === event.checkoutId) {
		return "settle";
	}
	if (input.bound) {
		return "pass";
	}
	const matches =
		transfer?.status === "awaiting_payment" &&
		Boolean(event.checkoutId && event.subscriptionId) &&
		transfer.checkoutId === event.checkoutId &&
		transfer.id === event.transferId &&
		transfer.toUserId === event.externalCustomerId;
	return matches ? "switch" : "refund";
}

/**
 * Refund every paid order of a transfer subscription that pays for no
 * server, then revoke it. Safe to repeat: only what is left to refund of
 * each order is refunded, and an ended subscription counts as revoked.
 */
export async function refundTransferPayment(
	polar: PolarClient,
	event: TransferPaymentEvent
): Promise<number> {
	const { subscriptionId } = event;
	if (!subscriptionId) {
		return 0;
	}
	const page = await polar.orders.list({ limit: 10, subscriptionId });
	const orders: { id: string; netAmount: number; refundedAmount?: number }[] =
		page.result.items.map((order) => ({
			id: order.id,
			netAmount: order.netAmount,
			refundedAmount: order.refundedAmount,
		}));
	const { order: paidOrder } = event;
	if (paidOrder && !orders.some((each) => each.id === paidOrder.id)) {
		orders.push(paidOrder);
	}
	let refunded = 0;
	for (const order of orders) {
		const left = order.netAmount - (order.refundedAmount ?? 0);
		if (left <= 0) {
			continue;
		}
		await polar.refunds.create({
			amount: left,
			comment: "Payment for a server handover that did not happen",
			orderId: order.id,
			reason: "customer_request",
			revokeBenefits: false,
		});
		refunded += left;
	}
	await revokeSubscription(polar, subscriptionId);
	return refunded;
}

/** Transfer payments: moves the server, or refunds an orphaned payment. */
export class TransferWebhooks {
	private readonly deps: Pick<AppDeps, "billing" | "bus">;

	constructor(deps: Pick<AppDeps, "billing" | "bus">) {
		this.deps = deps;
	}

	/**
	 * A transfer payment (a paid order or an active subscription). Returns
	 * whether the normal payment handling should run too. Idempotent:
	 * every step is a compare-and-set on recorded ids, so replays and events
	 * out of order change nothing twice.
	 */
	async paid(event: TransferPaymentEvent): Promise<boolean> {
		const { polar } = this.deps.billing;
		const server =
			event.serverId && isObjectIdString(event.serverId)
				? await GameServer.findById(event.serverId).exec()
				: null;
		const isBound = async () =>
			Boolean(
				event.subscriptionId && (await boundServer(event.subscriptionId))
			);
		const action = transferPaymentAction({
			bound: await isBound(),
			event,
			settlementCheckoutId:
				server?.ownershipTransferSettlement?.checkoutId ?? null,
			transfer: server?.ownershipTransfer ?? null,
		});
		if (action === "settle" && server) {
			await settleTransfer(polar, server._id);
			return true;
		}
		if (action === "pass") {
			return true;
		}
		if (action === "switch" && server && event.subscriptionId) {
			const moved = await switchPaidOwner(this.deps, server, {
				binding: {
					currentPeriodEnd: event.currentPeriodEnd,
					polarCustomerId: event.customerId,
					subscriptionId: event.subscriptionId,
				},
				checkoutId: event.checkoutId,
			});
			if (moved) {
				await settleTransfer(polar, server._id);
				return false;
			}
		}
		// Another event of the same payment may have moved it in between.
		if ((await isBound()) || !polar) {
			return false;
		}
		const refunded = await refundTransferPayment(polar, event);
		log.warn("transfer payment refunded: no handover is waiting for it", {
			checkoutId: event.checkoutId,
			serverId: event.serverId,
			subscriptionId: event.subscriptionId,
		});
		if (server) {
			await logActivity({
				message:
					"A payment for a handover that was no longer waiting was refunded",
				metadata: {
					checkoutId: event.checkoutId,
					refundedCents: refunded,
					subscriptionId: event.subscriptionId,
				},
				serverId: server._id.toString(),
				type: "billing.transfer_refunded",
				...(event.externalCustomerId
					? { userId: event.externalCustomerId }
					: {}),
			});
		}
		return false;
	}
}

/**
 * `handlers` with transfer payments taken out first. They carry
 * `metadata.kind = "transfer"` and are paid by the target, not the owner,
 * so the plan's payment handling (`markPlanPaid`, whose binding check
 * wants the owner as the customer) must not see them until the server
 * moved. Later events of the new owner's subscription (renewals, lapses)
 * reach the normal handlers.
 */
export function withTransferWebhooks(
	handlers: PolarWebhookHandlers,
	transfers: TransferWebhooks
): PolarWebhookHandlers {
	return {
		...handlers,
		onOrderPaid: async (payload) => {
			const order = payload.data;
			const sources = [order.metadata, order.subscription?.metadata];
			if (isTransferPayment(...sources)) {
				const pass = await transfers.paid({
					checkoutId: order.checkoutId ?? null,
					currentPeriodEnd: order.subscription?.currentPeriodEnd ?? null,
					customerId: order.customerId ?? null,
					externalCustomerId: order.customer?.externalId ?? null,
					order: {
						id: order.id,
						netAmount: order.netAmount,
						refundedAmount: order.refundedAmount,
					},
					serverId: stringOf("serverId", ...sources),
					subscriptionId: order.subscriptionId ?? null,
					transferId: stringOf("transferId", ...sources),
				});
				if (!pass) {
					return;
				}
			}
			return await handlers.onOrderPaid?.(payload);
		},
		onSubscriptionActive: async (payload) => {
			const sub = payload.data;
			if (isTransferPayment(sub.metadata)) {
				const pass = await transfers.paid(subscriptionEvent(sub));
				if (!pass) {
					return;
				}
			}
			return await handlers.onSubscriptionActive?.(payload);
		},
		onSubscriptionUpdated: async (payload) => {
			const sub = payload.data;
			if (sub.status === "active" && isTransferPayment(sub.metadata)) {
				const pass = await transfers.paid(subscriptionEvent(sub));
				if (!pass) {
					return;
				}
			}
			return await handlers.onSubscriptionUpdated?.(payload);
		},
	};
}

function subscriptionEvent(sub: {
	checkoutId?: string | null;
	currentPeriodEnd?: Date | null;
	customer?: { externalId?: string | null } | null;
	customerId?: string | null;
	id: string;
	metadata?: Metadata;
}): TransferPaymentEvent {
	return {
		checkoutId: sub.checkoutId ?? null,
		currentPeriodEnd: sub.currentPeriodEnd ?? null,
		customerId: sub.customerId ?? null,
		externalCustomerId: sub.customer?.externalId ?? null,
		serverId: stringOf("serverId", sub.metadata),
		subscriptionId: sub.id,
		transferId: stringOf("transferId", sub.metadata),
	};
}
