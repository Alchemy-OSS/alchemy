import type { PolarClient } from "@alchemy/auth/lib/payments";
import {
	GameServer,
	type GameServerDoc,
	GONE_SERVER_STATUSES,
} from "@alchemy/db/models/game-server.model";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import type { Types } from "mongoose";

import { ApiHttpError, conflict, paymentRequired } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import type { JobQueue } from "../provisioner/queue";
import { accountEvent } from "../services/account-events";
import { logActivity } from "../services/activity";
import type { ServerStore } from "../services/server-store";
import { assertAccountPaid, type UnpaidInvoicePort } from "./account-unpaid";

/**
 * Money review #4 and #12: usage billing has one Polar subscription per
 * account, not one per server. Polar meters aggregate a customer's events
 * by plan and state, so with one metered subscription per server every
 * subscription carrying the same meter billed the customer's whole usage
 * again (two Ember servers paid each other's minutes), and a server moved
 * to a plan whose meter none of the subscriptions carried was not billed at
 * all. One subscription on one product that carries every meter
 * (`POLAR_PRODUCTS["usage"]`) bills each minute once, and the account pays
 * one invoice and one payment fee a month whatever its server count.
 *
 * The first usage server of an account pays through a checkout; later
 * servers join the account's live subscription (`joinUsageAccount`).
 * Every server bound to the subscription records its id
 * (`billing.subscriptionId`), so a lapse suspends all of them and a
 * payment lifts all of them, and a delete only ends the subscription when
 * no other server uses it.
 */

const log = createLogger("billing.usage-account");

/** `POLAR_PRODUCTS` key of the one metered product of usage billing. */
export const USAGE_PRODUCT_SLUG = "usage";

/** Polar subscription statuses an account may join. */
const JOINABLE_STATUSES = new Set(["active", "trialing"]);

/** What the join decision reads of the subscription at Polar. */
export interface LiveUsageSubscription {
	cancelAtPeriodEnd: boolean;
	productId: string | null;
	status: string;
}

/**
 * Whether a new server can join the account's subscription: only an active
 * subscription on the usage product (a subscription from before money
 * review #4 carries one plan's meters only, so a new server gets its own
 * checkout). One set to end at the period end (its last server was
 * deleted) is renewed first.
 */
export function usageJoinDecision(
	live: LiveUsageSubscription,
	usageProductId: string
): "checkout" | "join" | "renew_and_join" {
	if (
		!JOINABLE_STATUSES.has(live.status) ||
		live.productId !== usageProductId
	) {
		return "checkout";
	}
	return live.cancelAtPeriodEnd ? "renew_and_join" : "join";
}

/** What `endUsageSubscription` does when a server is deleted. */
export type UsageDeleteAction = "keep" | "end_at_period_end";

/**
 * A deleted server keeps the subscription for the other live servers bound
 * to it; the last one ends it at the period end, so the final usage
 * (metered up to the delete) is still invoiced instead of being dropped by
 * an immediate revoke.
 */
export function usageDeleteAction(otherLiveServers: number): UsageDeleteAction {
	return otherLiveServers > 0 ? "keep" : "end_at_period_end";
}

/** Servers bound to `subscriptionId` that still use it (not deleted). */
export function liveBoundServers(
	subscriptionId: string,
	except?: Types.ObjectId
): Promise<GameServerDoc[]> {
	return GameServer.find({
		"billing.subscriptionId": subscriptionId,
		status: { $nin: GONE_SERVER_STATUSES },
		...(except ? { _id: { $ne: except } } : {}),
	})
		.sort({ createdAt: 1 })
		.exec();
}

/** The server bound to `subscriptionId`: a live one first, else the latest. */
export async function boundServer(
	subscriptionId: string
): Promise<GameServerDoc | null> {
	const live = await GameServer.findOne({
		"billing.subscriptionId": subscriptionId,
		status: { $nin: GONE_SERVER_STATUSES },
	})
		.sort({ createdAt: 1 })
		.exec();
	return (
		live ??
		(await GameServer.findOne({ "billing.subscriptionId": subscriptionId })
			.sort({ updatedAt: -1 })
			.exec())
	);
}

/** The usage subscription an account pays through, if it has one. */
export interface AccountUsageSubscription {
	currentPeriodEnd: Date | null;
	polarCustomerId: string | null;
	subscriptionId: string;
	/** A server bound to it is suspended (the account has an unpaid invoice). */
	suspended: boolean;
}

/**
 * The account's usage subscription: the one of its newest usage server
 * that has one (a live server first, so a renewed subscription wins over
 * one that ended with a deleted server), excluding `exceptServerId`.
 */
export async function findAccountUsageSubscription(
	userId: string,
	exceptServerId: Types.ObjectId
): Promise<AccountUsageSubscription | null> {
	const bound = {
		_id: { $ne: exceptServerId },
		"billing.mode": "usage" as const,
		"billing.subscriptionId": { $type: "string" as const },
		userId,
	};
	const server =
		(await GameServer.findOne({
			...bound,
			status: { $nin: GONE_SERVER_STATUSES },
		})
			.sort({ createdAt: -1 })
			.exec()) ??
		(await GameServer.findOne(bound).sort({ updatedAt: -1 }).exec());
	const subscriptionId = server?.billing?.subscriptionId;
	if (!(server && subscriptionId)) {
		return null;
	}
	const suspended = await GameServer.exists({
		"billing.subscriptionId": subscriptionId,
		status: { $nin: GONE_SERVER_STATUSES },
		suspendedAt: { $ne: null },
	}).exec();
	return {
		currentPeriodEnd: server.billing.currentPeriodEnd ?? null,
		polarCustomerId: server.billing.polarCustomerId ?? null,
		subscriptionId,
		suspended: Boolean(suspended),
	};
}

export interface UsageAccountDeps {
	/** The account "unpaid" flag (`account-unpaid.ts`). */
	invoices: UnpaidInvoicePort;
	polar: PolarClient | null;
	queue: JobQueue;
	store: ServerStore;
	/** `POLAR_PRODUCTS["usage"]`; null = not configured (checkout per server). */
	usageProductId: string | null;
}

/**
 * Usage billing: bind a new server (still `pending_payment`) to its
 * account's live usage subscription and queue its deploy, without a new
 * checkout. Returns false when the account has none it can join (the
 * caller opens a checkout). Refuses (402) while the account has an unpaid
 * invoice (security review: the account flag, which deleting the
 * suspended servers does not clear) or its servers are suspended: the new
 * server would only be another unpaid one.
 */
export async function joinUsageAccount(
	deps: UsageAccountDeps,
	server: Pick<GameServerDoc, "_id" | "billing" | "userId">
): Promise<boolean> {
	const { polar, usageProductId } = deps;
	if (!(polar && usageProductId) || server.billing?.mode !== "usage") {
		return false;
	}
	await assertAccountPaid(deps.invoices, server.userId.toString());
	const account = await findAccountUsageSubscription(
		server.userId.toString(),
		server._id
	);
	if (!account) {
		await refuseSecondCheckout(server);
		return false;
	}
	if (account.suspended) {
		throw paymentRequired(
			"Your account has an unpaid usage invoice. Pay it from Account, Manage billing, then create the server again."
		);
	}
	const { subscriptionId } = account;
	const live = await polar.subscriptions
		.get({ id: subscriptionId })
		.catch((error: unknown) => {
			log.error("usage subscription lookup failed", {
				error: errorMessage(error),
				subscriptionId,
			});
			throw new ApiHttpError(
				502,
				"billing_failed",
				"Could not reach the payment provider. Please try again."
			);
		});
	const decision = usageJoinDecision(
		{
			cancelAtPeriodEnd: live.cancelAtPeriodEnd,
			productId: live.productId ?? null,
			status: live.status,
		},
		usageProductId
	);
	if (decision === "checkout") {
		await refuseSecondCheckout(server);
		return false;
	}
	if (decision === "renew_and_join") {
		await polar.subscriptions.update({
			id: subscriptionId,
			subscriptionUpdate: { cancelAtPeriodEnd: false },
		});
	}
	const serverId = server._id.toString();
	const queued = await deps.store.update(
		serverId,
		{
			$push: { accountEvents: accountEvent("billing.paid", server.userId) },
			$set: {
				"billing.currentPeriodEnd":
					live.currentPeriodEnd ?? account.currentPeriodEnd,
				"billing.polarCustomerId": live.customerId ?? account.polarCustomerId,
				"billing.subscriptionId": subscriptionId,
				desiredState: "running",
				status: "queued",
				statusMessage: "Queued for provisioning",
			},
		},
		{ status: "pending_payment" }
	);
	if (!queued) {
		return false;
	}
	await deps.queue.enqueue(serverId, "deploy");
	await logActivity({
		message: "Billed with your account's usage subscription; server queued",
		metadata: { renewed: decision === "renew_and_join", subscriptionId },
		serverId,
		type: "billing.paid",
	});
	return true;
}

/**
 * Whether `userId` has another usage checkout open, which will open a
 * usage subscription when paid: a new usage server of theirs waiting for
 * its checkout, or a usage handover to them waiting for theirs (on any
 * server but `exceptServerId`).
 */
export async function openUsageCheckout(
	userId: string,
	exceptServerId: Types.ObjectId
): Promise<boolean> {
	const waiting = await GameServer.exists({
		_id: { $ne: exceptServerId },
		$or: [
			{ "billing.mode": "usage", status: "pending_payment", userId },
			{
				"ownershipTransfer.payment": "usage",
				"ownershipTransfer.status": "awaiting_payment",
				"ownershipTransfer.toUserId": userId,
				status: { $nin: GONE_SERVER_STATUSES },
			},
		],
	}).exec();
	return Boolean(waiting);
}

/**
 * Without an account subscription yet, a second usage server while the
 * first one still waits for its checkout would open a second subscription
 * (every minute billed twice): the owner finishes or deletes the first.
 * Security LOW 3: an open usage handover checkout of theirs counts too.
 */
async function refuseSecondCheckout(
	server: Pick<GameServerDoc, "_id" | "userId">
): Promise<void> {
	if (await openUsageCheckout(server.userId.toString(), server._id)) {
		throw conflict(
			"Another new server of yours is still waiting for payment. Complete that payment or delete that server first: all your servers share one subscription.",
			"payment_pending"
		);
	}
}

/**
 * Usage billing, on delete: keep the subscription while other servers use
 * it, otherwise set it to end at the period end so the final usage is
 * invoiced. Never throws (the server is deleted either way).
 */
export async function endUsageSubscription(
	polar: PolarClient | null,
	server: Pick<GameServerDoc, "_id" | "billing">
): Promise<UsageDeleteAction | null> {
	const subscriptionId = server.billing?.subscriptionId;
	if (!(polar && subscriptionId)) {
		return null;
	}
	const others = await liveBoundServers(subscriptionId, server._id);
	const action = usageDeleteAction(others.length);
	if (action === "keep") {
		return action;
	}
	try {
		await polar.subscriptions.update({
			id: subscriptionId,
			subscriptionUpdate: { cancelAtPeriodEnd: true },
		});
		await logActivity({
			message:
				"Usage subscription set to end at the end of the billing period, after the final usage is invoiced",
			metadata: { subscriptionId },
			serverId: server._id.toString(),
			type: "billing.canceled",
		});
	} catch (error) {
		log.warn("usage subscription cancel failed", {
			error: errorMessage(error),
			serverId: server._id.toString(),
			subscriptionId,
		});
	}
	return action;
}

/** What `failedUsageOrder` reads of a Polar order. */
export interface UsageOrder {
	paid: boolean;
	status: string;
	subscriptionId: string | null;
}

/**
 * Whether an `order.updated` event is a usage invoice that will not be
 * paid: an unpaid order of a subscription that Polar voided after its
 * payment attempts failed. A usage order still being retried keeps its
 * subscription `past_due`, which suspends through `subscription.updated`.
 */
export function failedUsageOrder(
	order: UsageOrder,
	mode: BillingMode
): boolean {
	return (
		mode === "usage" &&
		Boolean(order.subscriptionId) &&
		!order.paid &&
		order.status === "void"
	);
}
