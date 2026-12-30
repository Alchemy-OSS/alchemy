import type { PolarWebhookHandlers } from "@alchemy/auth";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { isObjectIdString } from "@alchemy/db/ids";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";

import { createLogger } from "../lib/logger";
import { waitWithLease } from "../lib/server-action-lock";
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
	/** The checkout the subscription was opened by (also on its renewals). */
	checkoutId: string | null;
	currentPeriodEnd: Date | null;
	customerId: string | null;
	externalCustomerId: string | null;
	/** The paid order of an `order.paid` event (refunded if it is the orphan's first). */
	order?: TransferOrder | null;
	serverId: string | null;
	subscriptionId: string | null;
	transferId: string | null;
}

/** What an orphan refund reads of a Polar order. */
interface TransferOrder {
	/** Set on the first order of a checkout only (null on renewals). */
	checkoutId?: string | null;
	id: string;
	netAmount: number;
	refundedAmount?: number;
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
 * What a transfer payment does (pure, for the tests). Every payment event
 * of a transfer subscription comes here for its whole life (its metadata
 * keeps `kind = "transfer"`), so only a checkout that matches the pending
 * or the just-settled handover moves or settles anything:
 * - `settle`: the server already moved with this checkout; end the old
 *   owner's billing again (a retry), then the normal handling.
 * - `pass`: the subscription pays for a server (a renewal of the new
 *   owner's subscription, a replay), or did once (`everBound`: the server
 *   moved on to someone else since; its last usage is still invoiced, its
 *   end is the settlement's job): the normal handling.
 * - `switch`: the payment of the pending transfer, by its target.
 * - `refund`: it never paid for a server (canceled, expired, replaced or
 *   paid by someone else): refund its checkout's order and end it.
 */
export function transferPaymentAction(input: {
	bound: boolean;
	/** The subscription paid for a handover of the server once. */
	everBound: boolean;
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
	if (input.bound || input.everBound) {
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
 * The first order of the checkout that opened the subscription (the one
 * payment an orphan refund gives back), as Polar shows it now.
 */
async function checkoutOrder(
	polar: PolarClient,
	event: TransferPaymentEvent
): Promise<TransferOrder | null> {
	const { checkoutId, subscriptionId } = event;
	if (!(checkoutId && subscriptionId)) {
		return null;
	}
	const page = await polar.orders.list({ limit: 10, subscriptionId });
	const listed = page.result.items.find(
		(order) => order.checkoutId === checkoutId
	);
	if (listed) {
		return listed;
	}
	return event.order?.checkoutId === checkoutId ? event.order : null;
}

/**
 * Refund a transfer subscription that never paid for a server, then
 * revoke it. Security HIGH: only its checkout's own first order is
 * refunded, never a later one (a renewal or a usage invoice). Safe to
 * repeat: only what is left to refund of that order is refunded, and an
 * ended subscription counts as revoked.
 */
export async function refundTransferPayment(
	polar: PolarClient,
	event: TransferPaymentEvent
): Promise<number> {
	const { subscriptionId } = event;
	if (!subscriptionId) {
		return 0;
	}
	// #64: parallel events of one subscription (order paid, subscription
	// active) refund one after the other, so the second sees the refund.
	return await waitWithLease(
		`transfer-refund:${subscriptionId}`,
		60_000,
		async () => {
			const order = await checkoutOrder(polar, event);
			const left = order ? order.netAmount - (order.refundedAmount ?? 0) : 0;
			if (order && left > 0) {
				await polar.refunds.create({
					amount: left,
					comment: "Payment for a server handover that did not happen",
					orderId: order.id,
					reason: "customer_request",
					revokeBenefits: false,
				});
			}
			await revokeSubscription(polar, subscriptionId);
			return Math.max(0, left);
		}
	);
}

/**
 * Whether the subscription of `event` pays for a server now (`bound`) or
 * paid for a handover of the event's server once (`everBound`: recorded
 * at the switch, or the old binding of the settlement still running).
 */
async function bindingOf(
	event: TransferPaymentEvent,
	server: GameServerDoc | null
): Promise<{ bound: boolean; everBound: boolean }> {
	const { subscriptionId } = event;
	if (!subscriptionId) {
		return { bound: false, everBound: false };
	}
	const everBound = Boolean(
		server?.transferSubscriptionIds?.includes(subscriptionId) ||
			server?.ownershipTransferSettlement?.oldSubscriptionId === subscriptionId
	);
	return { bound: Boolean(await boundServer(subscriptionId)), everBound };
}

const findEventServer = async (
	event: TransferPaymentEvent
): Promise<GameServerDoc | null> =>
	event.serverId && isObjectIdString(event.serverId)
		? await GameServer.findById(event.serverId).exec()
		: null;

/**
 * #230: the target paid, but the server changed since their checkout was
 * opened (its plan, its billing), so it cannot move for this payment. The
 * offer waits for them again, without that checkout. False when it was not
 * waiting for this checkout any more (another event moved the server).
 */
async function reopenOffer(
	event: TransferPaymentEvent,
	server: GameServerDoc
): Promise<boolean> {
	const reopened = await GameServer.updateOne(
		{
			_id: server._id,
			"ownershipTransfer.checkoutId": event.checkoutId,
			"ownershipTransfer.status": "awaiting_payment",
		},
		{
			$unset: {
				"ownershipTransfer.checkoutId": 1,
				"ownershipTransfer.checkoutUrl": 1,
				"ownershipTransfer.payment": 1,
				"ownershipTransfer.planId": 1,
				"ownershipTransfer.status": 1,
			},
		}
	).exec();
	return reopened.modifiedCount > 0;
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
		const server = await findEventServer(event);
		const action = transferPaymentAction({
			...(await bindingOf(event, server)),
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
		let reopened = false;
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
			reopened = await reopenOffer(event, server);
		}
		// Another event of the same payment may have moved it in between.
		const latest = await bindingOf(event, await findEventServer(event));
		if (latest.bound || latest.everBound || !polar) {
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
				message: reopened
					? "The server changed after the new owner's payment page was opened, so the payment was refunded. The offer is open again"
					: "A payment for a handover that was no longer waiting was refunded",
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
					// A renewal order has no checkout; its subscription keeps it.
					checkoutId:
						order.checkoutId ?? order.subscription?.checkoutId ?? null,
					currentPeriodEnd: order.subscription?.currentPeriodEnd ?? null,
					customerId: order.customerId ?? null,
					externalCustomerId: order.customer?.externalId ?? null,
					order: {
						checkoutId: order.checkoutId ?? null,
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
