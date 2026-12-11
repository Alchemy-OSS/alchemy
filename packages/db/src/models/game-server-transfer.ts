import mongoose from "mongoose";

const { Schema } = mongoose;

/**
 * Paid ownership transfers (sibling of `game-server.model.ts`, which is
 * near its size limit). The pending offer itself is
 * `GameServerFields.ownershipTransfer` (`GameServerOwnershipTransfer`).
 */

/** How the target of a paid transfer pays: their own subscription or usage account. */
export type GameServerTransferPayment = "subscription" | "usage";

/**
 * The old owner's billing still to end after the owner changed. Written in
 * the same update that moves `userId` and the payer binding to the new
 * owner, and cleared once the old subscription is ended (and, for a
 * subscription, the unused part of its period refunded). While it is set
 * the server has one owner who pays and the old owner may still be billed
 * too, never zero payers; ending it is retried (webhook, maintenance).
 */
export interface GameServerTransferSettlement {
	/** Attempts made to end the old billing. */
	attempts: number;
	/** The checkout the new owner paid (null: joined their usage account). */
	checkoutId: string | null;
	fromUserId: string;
	lastError: string | null;
	/** Another process is ending it until then. */
	leaseUntil: Date | null;
	/** Current period end of the old subscription (refund share). */
	oldPeriodEnd: Date | null;
	oldSubscriptionId: string | null;
	payment: GameServerTransferPayment;
	planId: string;
	/** Plan and location the old subscription paid for (the refund uses its last order's net amount). */
	planLocation: string | null;
	/**
	 * Refund of the old subscription's last order, recorded before it is
	 * sent: a retry skips it once Polar shows that order refunded this far,
	 * so it is never sent twice.
	 */
	refund: { orderId: string; targetRefundedCents: number } | null;
	switchedAt: Date;
	toUserId: string;
	transferId: string;
}

/** How the last transfer of a server ended (shown to both users). */
export interface GameServerTransferOutcome {
	at: Date;
	fromUserId: string;
	status: "completed" | "canceled" | "declined" | "expired";
	toUserId: string;
}

export interface GameServerTransferFields {
	/** The last transfer's end; null or absent when there was none. */
	ownershipTransferOutcome?: GameServerTransferOutcome | null;
	/** The old owner's billing still being ended; null when nothing is left. */
	ownershipTransferSettlement?: GameServerTransferSettlement | null;
	/**
	 * Every subscription a new owner paid this server with at a handover
	 * (added in the update that moves it). A transfer payment of one of
	 * them is never refunded as an orphan, also after the server moved on
	 * to someone else and that subscription pays for nothing any more.
	 */
	transferSubscriptionIds?: string[];
}

/** Schema paths of {@link GameServerTransferFields}. */
export const gameServerTransferPaths = {
	ownershipTransferOutcome: { default: null, type: Schema.Types.Mixed },
	ownershipTransferSettlement: { default: null, type: Schema.Types.Mixed },
	transferSubscriptionIds: { default: undefined, type: [String] },
};
