import type { GameServerFields } from "@alchemy/db/models/game-server.model";
import type { TransferOutcome } from "@alchemy/shared/ownership-transfer";

import { findUser } from "./users";

/** How long the end of a transfer stays visible in the panel. */
export const TRANSFER_OUTCOME_VISIBLE_MS = 30 * 86_400_000;

/**
 * How the last transfer of the server ended, for its old owner or its
 * target (anyone else: null): completed, canceled or declined (recorded),
 * or expired (an offer left past its expiry). Null when there is none
 * from the last 30 days.
 */
export async function lastTransferOutcome(
	server: Pick<
		GameServerFields,
		"ownershipTransfer" | "ownershipTransferOutcome" | "userId"
	>,
	userId: string,
	now = new Date()
): Promise<TransferOutcome | null> {
	const pending = server.ownershipTransfer;
	const stored = server.ownershipTransferOutcome;
	let found: {
		at: Date;
		status: TransferOutcome["status"];
		toUserId: string;
	} | null = null;
	if (
		pending?.toUserId &&
		new Date(pending.expiresAt).getTime() <= now.getTime() &&
		(userId === server.userId || userId === pending.toUserId)
	) {
		found = {
			at: new Date(pending.expiresAt),
			status: "expired",
			toUserId: pending.toUserId,
		};
	} else if (
		stored &&
		(userId === stored.fromUserId || userId === stored.toUserId)
	) {
		found = {
			at: new Date(stored.at),
			status: stored.status,
			toUserId: stored.toUserId,
		};
	}
	if (
		!found ||
		now.getTime() - found.at.getTime() > TRANSFER_OUTCOME_VISIBLE_MS
	) {
		return null;
	}
	const to = await findUser(found.toUserId);
	return {
		at: found.at.toISOString(),
		status: found.status,
		toName: to?.name || to?.email || "A member",
		toUserId: found.toUserId,
	};
}
