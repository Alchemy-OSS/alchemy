import { randomUUID } from "node:crypto";
import type { UserSummary } from "@alchemy/db/dto";
import { toObjectId } from "@alchemy/db/ids";
import {
	GameServer,
	type GameServerDoc,
	type GameServerFields,
	type GameServerOwnershipTransfer,
} from "@alchemy/db/models/game-server.model";
import type { GameServerTransferOutcome } from "@alchemy/db/models/game-server-transfer";
import { NotificationChannel } from "@alchemy/db/models/notification-channel.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import {
	type OwnershipTransferDto,
	TRANSFER_TTL_MS,
	type TransferPayment as TransferPaymentDto,
} from "@alchemy/shared/ownership-transfer";
import {
	accessFor,
	GRANTABLE_PERMISSIONS,
	OWNER_ACCESS,
} from "@alchemy/shared/permissions";
import { adoptedOrTrial } from "../lib/adopted";
import { ApiHttpError, conflict } from "../lib/errors";
import type { AppDeps } from "../types";

/**
 * Ownership transfer: the owner offers the server to an accepted member,
 * who accepts while signed in. The pending offer lives on the server
 * document (`ownershipTransfer`), so accepting is one compare-and-set
 * update that changes the owner and clears the offer together. Until that
 * update nothing changes.
 *
 * Billing decides who may receive a server and how
 * ({@link transferBillingDecision}): a server is never left owned by one
 * person and paid by another. A paid server moves only once the new owner
 * pays for it with their own payment account (`billing/transfer-*.ts`).
 */

export type TransferBlockReason =
	| "addons"
	| "adopted"
	| "extra_server"
	| "partner"
	| "payer_bound"
	| "plan_change"
	| "trial"
	| "unpaid";

/** How the new owner pays: nothing (free) or their own Polar billing. */
export type TransferPayment = "none" | "subscription" | "usage";

export type TransferBillingDecision =
	| {
			allowed: true;
			/**
			 * Conditions the decision relied on, repeated in the filter of the
			 * update that changes the owner, so the owner never changes after a
			 * payer was bound (or the billing changed) in between.
			 */
			filter: Record<string, unknown>;
			payment: TransferPayment;
	  }
	| { allowed: false; message: string; reason: TransferBlockReason };

const BLOCK_MESSAGES: Record<TransferBlockReason, string> = {
	addons:
		"Remove the extra memory, extra servers and Static IP from this server first (the unused part is refunded). The new owner can add them again. A server with extra storage cannot be handed over",
	adopted: "An adopted server cannot be handed over",
	extra_server:
		"An extra server belongs to its main server's plan, so it cannot be handed over on its own",
	partner:
		"This server was sold to a customer of its owner, so it cannot be handed over",
	payer_bound:
		"This server is still linked to the owner's payment account, so it cannot be handed over",
	plan_change:
		"This server's plan is being changed. Hand it over once the change is done",
	trial: "A free trial server cannot be handed over",
	unpaid:
		"This server's payment is not settled, so it cannot be handed over until it is paid",
};

const KNOWN_PLATFORM_MODES: ReadonlySet<string> = new Set<BillingMode>([
	"disabled",
	"subscription",
	"usage",
]);

/**
 * A server nobody pays for: free, no trial, nothing of Polar recorded, no
 * usage waiting to be billed to someone and not locked for a missed payment.
 */
const UNPAID_SERVER_FILTER: Record<string, unknown> = {
	"billing.checkoutId": null,
	"billing.mode": "free",
	"billing.pendingMeter": null,
	"billing.pendingUpgradePlanId": null,
	"billing.polarCustomerId": null,
	"billing.staticIpCheckoutId": null,
	"billing.staticIpSubscriptionId": null,
	"billing.subscriptionId": null,
	"billing.vmRoundUps.0": { $exists: false },
	suspendedAt: null,
	"trial.active": { $ne: true },
};

/**
 * Subscription billing: none of the add-ons with their own subscription on
 * the owner's card may be on, or have an open checkout, when it moves.
 */
const NO_ADDON_SUBSCRIPTIONS_FILTER: Record<string, unknown> = {
	"billing.staticIpCheckoutId": null,
	"billing.staticIpSubscriptionId": null,
	"planAddons.memoryCheckoutId": null,
	"planAddons.memorySubscriptionId": null,
	"planAddons.serversCheckoutId": null,
	"planAddons.serversSubscriptionId": null,
	"planStorage.checkoutId": null,
	"planStorage.subscriptionId": null,
};

const blocked = (reason: TransferBlockReason): TransferBillingDecision => ({
	allowed: false,
	message: BLOCK_MESSAGES[reason],
	reason,
});

export interface TransferBillingServer {
	adopted?: unknown;
	billing?: Partial<GameServerFields["billing"]> | null;
	extraServerOf?: string | null;
	partner?: unknown;
	pendingPlanId?: string | null;
	planAddons?: Partial<NonNullable<GameServerFields["planAddons"]>> | null;
	planStorage?: Partial<GameServerFields["planStorage"]>;
	status?: string;
	suspendedAt?: Date | null;
	trial?: { active?: boolean } | null;
}

/** Whether a free server still has something of a payer recorded. */
function payerBound(server: TransferBillingServer): boolean {
	const billing = server.billing ?? {};
	return Boolean(
		billing.subscriptionId ||
			billing.staticIpSubscriptionId ||
			billing.polarCustomerId ||
			billing.checkoutId ||
			billing.staticIpCheckoutId ||
			billing.pendingMeter ||
			billing.pendingUpgradePlanId ||
			(billing.vmRoundUps?.length ?? 0) > 0 ||
			server.suspendedAt
	);
}

/** Subscription billing: an add-on subscription or checkout of the owner's. */
export function hasAddonSubscriptions(server: TransferBillingServer): boolean {
	const billing = server.billing ?? {};
	const addons = server.planAddons ?? {};
	return Boolean(
		billing.staticIpSubscriptionId ||
			billing.staticIpCheckoutId ||
			addons.memorySubscriptionId ||
			addons.memoryCheckoutId ||
			addons.serversSubscriptionId ||
			addons.serversCheckoutId ||
			server.planStorage?.subscriptionId ||
			server.planStorage?.checkoutId
	);
}

/** A server without a payment: billing is off, or it is complimentary. */
function freeServerDecision(
	platformMode: BillingMode,
	server: TransferBillingServer
): TransferBillingDecision {
	if (platformMode !== "disabled" && server.extraServerOf) {
		return blocked("extra_server");
	}
	if (payerBound(server)) {
		return blocked("payer_bound");
	}
	return {
		allowed: true,
		filter: { ...UNPAID_SERVER_FILTER },
		payment: "none",
	};
}

/**
 * Whether billing lets this server change owner, and how the new owner pays.
 *
 * - A free trial: refused (the free hours and the trial slot belong to the
 *   old owner's account).
 * - Billing off, or a free server on a billed platform (complimentary):
 *   moves without a payment, as long as nothing is bound to a payer.
 * - An extra server: refused, it follows its main server's plan.
 * - A paid server (`billing.mode` is the platform's): the new owner pays
 *   with their own Polar billing first; refused while it is unpaid
 *   (waiting for its checkout, suspended), during a plan change and, with
 *   subscription billing, while an add-on with its own subscription is on
 *   (the owner removes it first and gets the unused part back).
 * - Adopted, or billed in another mode than the platform's: refused.
 */
export function transferBillingDecision(
	platformMode: BillingMode,
	server: TransferBillingServer
): TransferBillingDecision {
	const billing = server.billing ?? {};
	const mode = billing.mode ?? "free";
	const kind = adoptedOrTrial(server);
	if (kind) {
		return blocked(kind);
	}
	if (server.partner) {
		return blocked("partner");
	}
	if (!KNOWN_PLATFORM_MODES.has(platformMode)) {
		// Unknown modes are refused, never guessed.
		return blocked("payer_bound");
	}
	if (mode === "free") {
		return freeServerDecision(platformMode, server);
	}
	if (platformMode === "disabled" || mode !== platformMode) {
		return blocked("payer_bound");
	}
	if (server.extraServerOf) {
		return blocked("extra_server");
	}
	if (
		!billing.subscriptionId ||
		server.status === "pending_payment" ||
		server.suspendedAt
	) {
		return blocked("unpaid");
	}
	if (billing.pendingUpgradePlanId || server.pendingPlanId) {
		return blocked("plan_change");
	}
	const filter: Record<string, unknown> = {
		"billing.mode": mode,
		"billing.pendingUpgradePlanId": null,
		"billing.subscriptionId": billing.subscriptionId,
		extraServerOf: null,
		pendingPlanId: null,
		suspendedAt: null,
		"trial.active": { $ne: true },
	};
	if (mode === "subscription") {
		if (hasAddonSubscriptions(server)) {
			return blocked("addons");
		}
		return {
			allowed: true,
			filter: { ...filter, ...NO_ADDON_SUBSCRIPTIONS_FILTER },
			payment: "subscription",
		};
	}
	// Usage billing: extra memory and the Static IP are billed by the hour
	// with the server, to whoever owns it when the minutes are metered.
	return { allowed: true, filter, payment: "usage" };
}

/** 409 `transfer_blocked` with the decision's message. */
export const transferBlocked = (message: string) =>
	new ApiHttpError(409, "transfer_blocked", message);

/** 409 `transfer_unavailable`: no pending transfer (none, expired, used). */
export const transferUnavailable = (
	message = "This handover is no longer available"
) => new ApiHttpError(409, "transfer_unavailable", message);

/** The pending transfer of a server, or null (none or expired). */
export function pendingTransfer(
	server: Pick<GameServerFields, "ownershipTransfer">,
	now = new Date()
): GameServerOwnershipTransfer | null {
	const transfer = server.ownershipTransfer;
	if (!(transfer?.toUserId && transfer.expiresAt)) {
		return null;
	}
	return new Date(transfer.expiresAt).getTime() > now.getTime()
		? transfer
		: null;
}

/** A new pending transfer to `toUserId`, expiring like an invite. */
export function newTransfer(
	toUserId: string,
	now = new Date()
): GameServerOwnershipTransfer {
	return {
		expiresAt: new Date(now.getTime() + TRANSFER_TTL_MS),
		id: randomUUID(),
		startedAt: now,
		toUserId,
	};
}

/** The record of how a transfer ended (`ownershipTransferOutcome`). */
export function transferOutcome(
	status: GameServerTransferOutcome["status"],
	users: { fromUserId: string; toUserId: string },
	now = new Date()
): GameServerTransferOutcome {
	return { at: now, status, ...users };
}

/** Servers that can change owner: not deleted and not being deleted. */
export function transferableStatus(
	server: Pick<GameServerFields, "status">
): boolean {
	return server.status !== "deleted" && server.status !== "deleting";
}

/** Whether the typed name confirms the transfer (like the delete dialog). */
export function nameConfirmed(serverName: string, typed: string): boolean {
	return typed.trim() === serverName.trim() && serverName.trim().length > 0;
}

export function toTransferDto(
	transfer: GameServerOwnershipTransfer,
	from: { id: string; user: UserSummary | null },
	to: UserSummary | null,
	payment: TransferPaymentDto | null = null
): OwnershipTransferDto {
	return {
		...(payment ? { payment } : {}),
		expiresAt: new Date(transfer.expiresAt).toISOString(),
		fromName: from.user?.name || "The owner",
		fromUserId: from.id,
		startedAt: new Date(transfer.startedAt).toISOString(),
		toEmail: to?.email ?? "",
		toName: to?.name || "A member",
		toUserId: transfer.toUserId,
	};
}

/** Permissions the old owner keeps as a member: every grantable one. */
export const FORMER_OWNER_PERMISSIONS = [...GRANTABLE_PERMISSIONS];

/**
 * Filter of the membership rows that count as members: the owner is never
 * one. A row of the owner can be left behind by an accept that stopped
 * half way; it grants nothing (the owner check wins), is never listed and
 * takes no seat.
 */
export function memberRowsFilter(server: {
	_id: GameServerDoc["_id"];
	userId: string;
}) {
	return { serverId: server._id, userId: { $ne: server.userId } };
}

/**
 * Change the owner to `newOwnerId` (the target of the pending transfer).
 * The caller has checked who is asking, consent and the server limit.
 *
 * 1. The old owner gets a membership row with every grantable permission.
 *    It grants nothing while they still own the server.
 * 2. One compare-and-set update flips `userId` and clears the transfer. Its
 *    filter repeats everything that must still hold: the old owner, a live
 *    server, this pending transfer, and the billing conditions.
 * 3. The new owner's membership row is removed, the server's notification
 *    channels name the new owner and both users' open sockets get their
 *    new access.
 *
 * Throws 409 when the update matches nothing (canceled, expired, deleted,
 * a payer was bound, or another request won); the owner has not changed
 * then. The row of step 1 is left in place on purpose: removing it could
 * race with an accept that does succeed and lock the old owner out, and
 * while they own the server it is inert (see {@link memberRowsFilter}).
 */
export async function applyOwnershipTransfer(
	deps: Pick<AppDeps, "billing" | "bus">,
	server: GameServerDoc,
	newOwnerId: string,
	now = new Date()
): Promise<GameServerDoc> {
	const oldOwnerId = server.userId;
	const decision = transferBillingDecision(deps.billing.mode, server);
	if (!decision.allowed) {
		throw transferBlocked(decision.message);
	}
	if (decision.payment !== "none") {
		// A paid server moves when the new owner's payment is confirmed.
		throw transferUnavailable("This server moves once you have paid for it");
	}
	const transfer = pendingTransfer(server, now);
	if (!transfer || transfer.toUserId !== newOwnerId) {
		throw transferUnavailable();
	}
	if (newOwnerId === oldOwnerId) {
		throw transferUnavailable();
	}
	const target = await ServerMember.exists({
		serverId: server._id,
		userId: newOwnerId,
	}).exec();
	if (!target) {
		throw transferUnavailable(
			"Only a member of this server can become its owner"
		);
	}
	await keepFormerOwnerAsMember(server._id, oldOwnerId, newOwnerId);
	const updated = await GameServer.findOneAndUpdate(
		{
			...decision.filter,
			_id: server._id,
			"ownershipTransfer.expiresAt": { $gt: now },
			"ownershipTransfer.toUserId": newOwnerId,
			status: { $nin: ["deleted", "deleting"] },
			userId: oldOwnerId,
		},
		{
			$set: {
				ownershipTransfer: null,
				ownershipTransferOutcome: transferOutcome(
					"completed",
					{
						fromUserId: oldOwnerId,
						toUserId: newOwnerId,
					},
					now
				),
				userId: newOwnerId,
			},
		},
		{ returnDocument: "after" }
	).exec();
	if (!updated) {
		throw transferUnavailable();
	}
	await finishOwnerChange(deps, server._id, oldOwnerId, newOwnerId);
	return updated;
}

/**
 * Step 1 of a change of owner: the old owner gets a membership row with
 * every grantable permission (inert while they still own the server).
 */
export async function keepFormerOwnerAsMember(
	serverId: GameServerDoc["_id"],
	oldOwnerId: string,
	newOwnerId: string
): Promise<void> {
	await ServerMember.updateOne(
		{ serverId, userId: oldOwnerId },
		{
			$set: { permissions: FORMER_OWNER_PERMISSIONS },
			$setOnInsert: { invitedBy: newOwnerId },
		},
		{ upsert: true }
	).exec();
}

/**
 * Step 3 of a change of owner, once `userId` changed: the new owner's
 * membership row goes, the notification channels name the new owner and
 * both users' open sockets get their new access.
 */
export async function finishOwnerChange(
	deps: Pick<AppDeps, "bus">,
	serverObjectId: GameServerDoc["_id"],
	oldOwnerId: string,
	newOwnerId: string
): Promise<void> {
	const serverId = serverObjectId.toString();
	// The owner is never a membership row.
	await ServerMember.deleteOne({
		serverId: serverObjectId,
		userId: newOwnerId,
	}).exec();
	// The "channel was turned off" email goes to the owner of the server.
	await NotificationChannel.updateMany(
		{ ownerId: oldOwnerId, serverId: toObjectId(serverId) },
		{ $set: { ownerId: newOwnerId } }
	).exec();
	deps.bus.publishAccess(serverId, newOwnerId, OWNER_ACCESS);
	deps.bus.publishAccess(
		serverId,
		oldOwnerId,
		accessFor("member", FORMER_OWNER_PERMISSIONS)
	);
}

/**
 * 409 for a caller who is neither the owner nor the target of a transfer.
 * It does not tell whether the server is on offer to someone else.
 */
export const noTransferForCaller = () =>
	transferUnavailable("There is no handover waiting for you");

/** 409 when a transfer is started for someone who cannot receive it. */
export const invalidTransferTarget = (message: string) =>
	conflict(message, "transfer_invalid_target");
