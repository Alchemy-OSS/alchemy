import { z } from "zod";

import { INVITE_TTL_MS } from "./permissions";

/** A pending transfer expires like an invite (7 days). */
export const TRANSFER_TTL_MS = INVITE_TTL_MS;
/** Last path segment of the transfer routes (never a membership id). */
export const TRANSFER_SEGMENT = "transfer";

/**
 * The owner hands the server to an accepted member, who accepts while
 * signed in. Until then nothing changes and the owner can cancel. The old
 * owner becomes a member with every grantable permission.
 *
 *   GET    /api/servers/:id/members/transfer         -> OwnershipTransferResponse (owner and target see it)
 *   POST   /api/servers/:id/members/transfer         StartTransferInput -> OwnershipTransferResponse (owner, session only)
 *   DELETE /api/servers/:id/members/transfer         -> { ok } (owner cancels, target declines)
 *   POST   /api/servers/:id/members/transfer/accept  -> AcceptTransferResponse (target, session only)
 *
 * A paid server (subscription or usage billing) changes owner only once
 * the target pays for it with their own payment account: accepting opens
 * a checkout (or joins the target's usage subscription), and the owner
 * changes when the payment is confirmed. The old owner's billing then ends
 * (the unused part of a subscription period is refunded).
 */

/** How the target pays for a server they accept. */
export const TransferPaymentKindSchema = z.enum(["subscription", "usage"]);
export type TransferPaymentKind = z.infer<typeof TransferPaymentKindSchema>;

/** Where a paid transfer stands: offered, or the target's checkout is open. */
export const TransferPaymentStatusSchema = z.enum([
	"offered",
	"awaiting_payment",
]);
export type TransferPaymentStatus = z.infer<typeof TransferPaymentStatusSchema>;

/** What the target pays to accept a paid server (absent when it is free). */
export const TransferPaymentSchema = z.object({
	/** The plan's price in the server's location, in cents per `interval`. */
	amountCents: z.number(),
	interval: z.enum(["month", "hour"]),
	kind: TransferPaymentKindSchema,
	status: TransferPaymentStatusSchema,
});
export type TransferPayment = z.infer<typeof TransferPaymentSchema>;

/** How the last transfer of the server ended (shown to both sides). */
export const TransferOutcomeSchema = z.object({
	at: z.string(),
	status: z.enum(["completed", "canceled", "declined", "expired"]),
	toName: z.string(),
	toUserId: z.string(),
});
export type TransferOutcome = z.infer<typeof TransferOutcomeSchema>;

export const OwnershipTransferDtoSchema = z.object({
	expiresAt: z.string(),
	/** Name of the owner who started it. */
	fromName: z.string(),
	fromUserId: z.string(),
	/** The payment the target makes to accept; absent for a free server. */
	payment: TransferPaymentSchema.optional(),
	startedAt: z.string(),
	toEmail: z.string(),
	toName: z.string(),
	toUserId: z.string(),
});
export type OwnershipTransferDto = z.infer<typeof OwnershipTransferDtoSchema>;

export const OwnershipTransferResponseSchema = z.object({
	/**
	 * For the owner and the target: why this server cannot be handed over
	 * right now (for example it is paid with the owner's subscription).
	 * Null when it can. Absent for anyone else.
	 */
	blocked: z.string().nullable().optional(),
	/**
	 * How the last transfer ended, for its old owner and its target while
	 * no new one is pending. Absent when there is none to show.
	 */
	outcome: TransferOutcomeSchema.optional(),
	/** The pending transfer, for the owner and the target; null otherwise. */
	transfer: OwnershipTransferDtoSchema.nullable(),
});
export type OwnershipTransferResponse = z.infer<
	typeof OwnershipTransferResponseSchema
>;

export const StartTransferInputSchema = z.object({
	/** The server's name, typed by the owner to confirm. */
	confirmName: z.string().max(200),
	/** Membership id of the accepted member who receives the server. */
	memberId: z.string().min(1).max(64),
});
export type StartTransferInput = z.infer<typeof StartTransferInputSchema>;

export const AcceptTransferResponseSchema = z.object({
	/** Paid server: the target's checkout, where they pay before it moves. */
	checkoutUrl: z.string().optional(),
	serverId: z.string(),
	/**
	 * Paid server: `completed` when it moved already (joined the target's
	 * usage subscription), `awaiting_payment` until the checkout is paid.
	 * Absent for a free server, which always moves at once.
	 */
	status: z.enum(["completed", "awaiting_payment"]).optional(),
});
export type AcceptTransferResponse = z.infer<
	typeof AcceptTransferResponseSchema
>;
