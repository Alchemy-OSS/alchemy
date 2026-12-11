import { randomUUID } from "node:crypto";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import {
	GameServer,
	type GameServerDoc,
	type GameServerOwnershipTransfer,
	GONE_SERVER_STATUSES,
} from "@alchemy/db/models/game-server.model";
import { planInLocation } from "@alchemy/shared/location-prices";
import type {
	AcceptTransferResponse,
	TransferPayment,
} from "@alchemy/shared/ownership-transfer";
import { getPlan } from "@alchemy/shared/plans";

import {
	ApiHttpError,
	conflict,
	paymentRequired,
	serviceUnavailable,
} from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import {
	transferBillingDecision,
	transferUnavailable,
} from "../services/ownership-transfer";
import type { AppDeps } from "../types";
import { assertAccountPaid, mongoUnpaidInvoices } from "./account-unpaid";
import { settleTransfer, switchPaidOwner } from "./transfer-settlement";
import {
	findAccountUsageSubscription,
	usageJoinDecision,
} from "./usage-account";

const log = createLogger("transfer-checkout");

/**
 * Accepting a paid server: the target pays with their own Polar billing
 * before it moves. Subscription billing opens a checkout of the plan's
 * product; usage billing joins the target's usage subscription at once
 * (no payment step) or opens a checkout of the usage product. The checkout
 * carries `metadata.kind = "transfer"` and its id is stored on the pending
 * transfer: the webhook (`transfer-webhooks.ts`) moves the server only for
 * a payment of that checkout by the target.
 */

/** Checkout metadata `kind` of a transfer payment (webhooks route on it). */
export const TRANSFER_METADATA_KIND = "transfer";

/**
 * A pending transfer whose checkout is open lasts at least this long, so
 * a payment made just before the offer would have expired still moves it.
 */
export const CHECKOUT_GRACE_MS = 2 * 60 * 60_000;

/** Polar checkout statuses of a checkout that can no longer be paid. */
const DEAD_CHECKOUT_STATUSES = new Set(["expired", "failed"]);

type Deps = Pick<AppDeps, "billing" | "bus" | "config">;

interface Payer {
	email: string;
	id: string;
	name?: string | null;
}

/**
 * What the target pays to accept, for the panel: the plan's monthly price
 * (subscription) or hourly rate (usage) in the server's location. Null for
 * a free server or one that cannot be handed over.
 */
export function transferPaymentQuote(
	platformMode: AppDeps["billing"]["mode"],
	server: GameServerDoc,
	transfer: GameServerOwnershipTransfer | null
): TransferPayment | null {
	const decision = transferBillingDecision(platformMode, server);
	const plan = getPlan(server.planId);
	if (!(decision.allowed && plan) || decision.payment === "none") {
		return null;
	}
	const prices = planInLocation(plan, server.location);
	const status =
		transfer?.status === "awaiting_payment" ? "awaiting_payment" : "offered";
	return decision.payment === "subscription"
		? {
				amountCents: prices.priceMonthlyCents,
				interval: "month",
				kind: "subscription",
				status,
			}
		: {
				amountCents: prices.priceHourlyCents,
				interval: "hour",
				kind: "usage",
				status,
			};
}

function polarOf(deps: Deps): PolarClient {
	const { polar } = deps.billing;
	if (!polar) {
		throw serviceUnavailable(
			"Billing is not configured",
			"billing_not_configured"
		);
	}
	return polar;
}

const providerFailed = () =>
	new ApiHttpError(
		502,
		"checkout_failed",
		"Could not reach the payment provider. Nothing was changed; please try again."
	);

/**
 * Usage billing: move the server at once when the target already pays
 * through a usage subscription it can join. Returns the response, or null
 * when they need a checkout.
 */
async function joinTargetUsageAccount(
	deps: Deps,
	polar: PolarClient,
	server: GameServerDoc,
	payer: Payer
): Promise<AcceptTransferResponse | null> {
	const usageProductId = deps.billing.usageProductId();
	const account = await findAccountUsageSubscription(payer.id, server._id);
	if (!(account && usageProductId)) {
		return null;
	}
	if (account.suspended) {
		throw paymentRequired(
			"Your account has an unpaid usage invoice. Pay it from Account, Manage billing, then accept again."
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
			throw providerFailed();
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
		return null;
	}
	if (decision === "renew_and_join") {
		await polar.subscriptions.update({
			id: subscriptionId,
			subscriptionUpdate: { cancelAtPeriodEnd: false },
		});
	}
	const moved = await switchPaidOwner(deps, server, {
		binding: {
			currentPeriodEnd: live.currentPeriodEnd ?? account.currentPeriodEnd,
			polarCustomerId: live.customerId ?? account.polarCustomerId,
			subscriptionId,
		},
		checkoutId: null,
	});
	if (!moved) {
		throw transferUnavailable();
	}
	await settleTransfer(polar, server._id).catch(() => {
		// Recorded on the server; the maintenance loop retries it.
	});
	return { serverId: server._id.toString(), status: "completed" };
}

/**
 * Usage billing without an account subscription yet: a second checkout
 * while another one of the target's is open would open a second usage
 * subscription (every minute billed twice).
 */
async function refuseSecondUsageCheckout(
	server: GameServerDoc,
	payerId: string
): Promise<void> {
	const waiting = await GameServer.exists({
		_id: { $ne: server._id },
		$or: [
			{ "billing.mode": "usage", status: "pending_payment", userId: payerId },
			{
				"ownershipTransfer.payment": "usage",
				"ownershipTransfer.status": "awaiting_payment",
				"ownershipTransfer.toUserId": payerId,
				status: { $nin: GONE_SERVER_STATUSES },
			},
		],
	}).exec();
	if (waiting) {
		throw conflict(
			"Another payment of yours for a server is still open. Complete it first: all your servers share one usage subscription.",
			"payment_pending"
		);
	}
}

/** The open checkout of the transfer, if it can still be paid. */
async function reusableCheckout(
	polar: PolarClient,
	transfer: GameServerOwnershipTransfer
): Promise<string | null> {
	if (!(transfer.checkoutId && transfer.checkoutUrl)) {
		return null;
	}
	const checkout = await polar.checkouts
		.get({ id: transfer.checkoutId })
		.catch((error: unknown) => {
			log.error("transfer checkout lookup failed", {
				checkoutId: transfer.checkoutId,
				error: errorMessage(error),
			});
			throw providerFailed();
		});
	return DEAD_CHECKOUT_STATUSES.has(checkout.status)
		? null
		: transfer.checkoutUrl;
}

/**
 * The target accepts a paid server (the route checked who asks, consent,
 * the server limit and that the transfer is pending): returns the
 * checkout to pay, or `completed` when it moved already.
 */
export async function acceptPaidTransfer(
	deps: Deps,
	server: GameServerDoc,
	payer: Payer,
	now = new Date()
): Promise<AcceptTransferResponse> {
	const serverId = server._id.toString();
	const transfer = server.ownershipTransfer;
	const decision = transferBillingDecision(deps.billing.mode, server);
	if (!(transfer && decision.allowed) || decision.payment === "none") {
		throw transferUnavailable();
	}
	const polar = polarOf(deps);
	await assertAccountPaid(mongoUnpaidInvoices, payer.id);
	const reused = await reusableCheckout(polar, transfer);
	if (reused) {
		return { checkoutUrl: reused, serverId, status: "awaiting_payment" };
	}
	if (decision.payment === "usage") {
		const joined = await joinTargetUsageAccount(deps, polar, server, payer);
		if (joined) {
			return joined;
		}
		await refuseSecondUsageCheckout(server, payer.id);
	}
	const productId =
		decision.payment === "usage"
			? deps.billing.usageProductId()
			: deps.billing.productIdForPlan(server.planId, server.location);
	if (!productId) {
		throw serviceUnavailable(
			`No Polar product is configured for plan "${server.planId}" in ${server.location} (POLAR_PRODUCTS)`,
			"billing_not_configured"
		);
	}
	const transferId = transfer.id ?? randomUUID();
	const checkout = await polar.checkouts
		.create({
			customerEmail: payer.email,
			externalCustomerId: payer.id,
			metadata: {
				kind: TRANSFER_METADATA_KIND,
				planId: server.planId,
				serverId,
				transferId,
			},
			products: [productId],
			successUrl: `${deps.config.publicWebUrl}/servers/${serverId}/settings`,
			...(payer.name ? { customerName: payer.name } : {}),
		})
		.catch((error: unknown) => {
			log.error("transfer checkout creation failed", {
				error: errorMessage(error),
				serverId,
			});
			throw providerFailed();
		});
	const expiresAt = new Date(
		Math.max(
			new Date(transfer.expiresAt).getTime(),
			now.getTime() + CHECKOUT_GRACE_MS
		)
	);
	// Compare-and-set on the checkout that was read: of two accepts at the
	// same time one stores its checkout, the other answers with that one.
	const stored = await GameServer.findOneAndUpdate(
		{
			_id: server._id,
			"ownershipTransfer.checkoutId": transfer.checkoutId ?? null,
			"ownershipTransfer.expiresAt": { $gt: now },
			"ownershipTransfer.toUserId": payer.id,
			ownershipTransferSettlement: null,
			userId: server.userId,
		},
		{
			$set: {
				"ownershipTransfer.checkoutId": checkout.id,
				"ownershipTransfer.checkoutUrl": checkout.url,
				"ownershipTransfer.expiresAt": expiresAt,
				"ownershipTransfer.id": transferId,
				"ownershipTransfer.payment": decision.payment,
				"ownershipTransfer.planId": server.planId,
				"ownershipTransfer.status": "awaiting_payment",
			},
		},
		{ returnDocument: "after" }
	).exec();
	if (stored) {
		return { checkoutUrl: checkout.url, serverId, status: "awaiting_payment" };
	}
	const winner = await GameServer.findById(server._id).exec();
	const url = winner?.ownershipTransfer?.checkoutUrl;
	if (winner?.ownershipTransfer?.toUserId === payer.id && url) {
		return { checkoutUrl: url, serverId, status: "awaiting_payment" };
	}
	throw transferUnavailable();
}
