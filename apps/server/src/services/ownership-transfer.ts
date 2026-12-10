import type { UserSummary } from "@alchemy/db/dto";
import { toObjectId } from "@alchemy/db/ids";
import {
	GameServer,
	type GameServerDoc,
	type GameServerFields,
	type GameServerOwnershipTransfer,
} from "@alchemy/db/models/game-server.model";
import { NotificationChannel } from "@alchemy/db/models/notification-channel.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import {
	type OwnershipTransferDto,
	TRANSFER_TTL_MS,
} from "@alchemy/shared/ownership-transfer";
import {
	accessFor,
	GRANTABLE_PERMISSIONS,
	OWNER_ACCESS,
} from "@alchemy/shared/permissions";
import { ApiHttpError, conflict, forbidden } from "../lib/errors";
import type { AppDeps } from "../types";

/**
 * Ownership transfer: the owner offers the server to an accepted member,
 * who accepts while signed in. The pending offer lives on the server
 * document (`ownershipTransfer`), so accepting is one compare-and-set
 * update that changes the owner and clears the offer together. Until that
 * update nothing changes.
 *
 * Billing decides who may receive a server ({@link transferBillingDecision}):
 * a server is never left owned by one person and paid by another.
 */

export type TransferBlockReason =
	| "payer_bound"
	| "subscription"
	| "trial"
	| "usage";

export type TransferBillingDecision =
	| {
			allowed: true;
			/**
			 * Conditions the decision relied on, repeated in the filter of the
			 * update that changes the owner, so the owner never changes after a
			 * payer was bound in between.
			 */
			filter: Record<string, unknown>;
	  }
	| { allowed: false; message: string; reason: TransferBlockReason };

const BLOCK_MESSAGES: Record<TransferBlockReason, string> = {
	payer_bound:
		"This server is still linked to the owner's payment account, so it cannot be handed over",
	subscription:
		"This server is paid with the owner's subscription, which cannot be moved to another account yet, so it cannot be handed over",
	trial: "A free trial server cannot be handed over",
	usage:
		"This server is billed by the hour to the owner's payment account, which cannot be moved to another account yet, so it cannot be handed over",
};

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

const blocked = (reason: TransferBlockReason): TransferBillingDecision => ({
	allowed: false,
	message: BLOCK_MESSAGES[reason],
	reason,
});

/**
 * Whether billing lets this server change owner.
 *
 * - Billing off and nothing bound to a payer: allowed.
 * - A free trial: refused (the free hours and the trial slot belong to the
 *   old owner's account).
 * - Subscription billing: refused. The Polar subscription (and the Static
 *   IP add-on's) would stay on the old owner's card.
 * - Usage billing: refused. The server still has its own Polar checkout on
 *   the old owner's customer, the code cannot tell whether the new owner
 *   has a working payment method, and usage buckets keep the user they
 *   were opened with, so minutes would cross payers.
 * - Billing off but a subscription, customer, checkout, unbilled usage or
 *   a payment lock is still recorded: refused, a payer is still bound.
 */
export function transferBillingDecision(
	platformMode: BillingMode,
	server: {
		billing?: Partial<GameServerFields["billing"]> | null;
		suspendedAt?: Date | null;
		trial?: { active?: boolean } | null;
	}
): TransferBillingDecision {
	const billing = server.billing ?? {};
	const mode = billing.mode ?? "free";
	if (server.trial?.active) {
		return blocked("trial");
	}
	if (platformMode === "subscription" || mode === "subscription") {
		return blocked("subscription");
	}
	if (platformMode === "usage" || mode === "usage") {
		return blocked("usage");
	}
	if (platformMode !== "disabled" || mode !== "free") {
		// Unknown modes are refused, never guessed.
		return blocked("payer_bound");
	}
	const bound =
		billing.subscriptionId ||
		billing.staticIpSubscriptionId ||
		billing.polarCustomerId ||
		billing.checkoutId ||
		billing.staticIpCheckoutId ||
		billing.pendingMeter ||
		billing.pendingUpgradePlanId ||
		(billing.vmRoundUps?.length ?? 0) > 0 ||
		server.suspendedAt;
	if (bound) {
		return blocked("payer_bound");
	}
	return { allowed: true, filter: { ...UNPAID_SERVER_FILTER } };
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
		startedAt: now,
		toUserId,
	};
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
	to: UserSummary | null
): OwnershipTransferDto {
	return {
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
 * The per-account server limit of the create route, for the new owner:
 * 403 when they already own `maxServersPerUser` servers.
 */
export async function assertBelowServerLimit(
	userId: string,
	maxServersPerUser: number
): Promise<void> {
	const count = await GameServer.countDocuments({
		status: { $ne: "deleted" },
		userId,
	}).exec();
	if (count >= maxServersPerUser) {
		throw forbidden(`You can have at most ${maxServersPerUser} servers`);
	}
}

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
	const serverId = server._id.toString();
	const oldOwnerId = server.userId;
	const decision = transferBillingDecision(deps.billing.mode, server);
	if (!decision.allowed) {
		throw transferBlocked(decision.message);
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
	await ServerMember.updateOne(
		{ serverId: server._id, userId: oldOwnerId },
		{
			$set: { permissions: FORMER_OWNER_PERMISSIONS },
			$setOnInsert: { invitedBy: newOwnerId },
		},
		{ upsert: true }
	).exec();
	const updated = await GameServer.findOneAndUpdate(
		{
			...decision.filter,
			_id: server._id,
			"ownershipTransfer.expiresAt": { $gt: now },
			"ownershipTransfer.toUserId": newOwnerId,
			status: { $nin: ["deleted", "deleting"] },
			userId: oldOwnerId,
		},
		{ $set: { ownershipTransfer: null, userId: newOwnerId } },
		{ returnDocument: "after" }
	).exec();
	if (!updated) {
		throw transferUnavailable();
	}
	// The owner is never a membership row.
	await ServerMember.deleteOne({
		serverId: server._id,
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
	return updated;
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
