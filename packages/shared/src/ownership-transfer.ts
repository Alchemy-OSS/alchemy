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
 */
export const OwnershipTransferDtoSchema = z.object({
	expiresAt: z.string(),
	/** Name of the owner who started it. */
	fromName: z.string(),
	fromUserId: z.string(),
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
	serverId: z.string(),
});
export type AcceptTransferResponse = z.infer<
	typeof AcceptTransferResponseSchema
>;
