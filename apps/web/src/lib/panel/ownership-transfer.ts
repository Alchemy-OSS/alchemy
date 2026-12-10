import type {
	OwnershipTransferDto,
	OwnershipTransferResponse,
} from "@alchemy/shared/ownership-transfer";
import type { MemberDto } from "@alchemy/shared/permissions";

import { ApiRequestError } from "@/lib/api-request";

/**
 * Settings → Members: handing the server to another member. The owner
 * offers it to an accepted member and can cancel; that member accepts or
 * declines on their own Settings tab. When billing blocks it, the API's
 * reason replaces the button.
 */

/** 409 code of a transfer that billing does not allow. */
export const TRANSFER_BLOCKED = "transfer_blocked";
/** 409 code of an offer that is gone (expired, canceled or already used). */
export const TRANSFER_UNAVAILABLE = "transfer_unavailable";

/** Who can receive the server: accepted members, never the owner. */
export function transferCandidates(members: readonly MemberDto[]): MemberDto[] {
	return members.filter((member) => member.role === "member");
}

export type OwnerTransferState =
	| { blocked: string | null; kind: "pending"; transfer: OwnershipTransferDto }
	| { kind: "blocked"; reason: string }
	| { kind: "no-members" }
	| { kind: "ready" };

/**
 * What the owner sees. A pending offer always shows, so it can be
 * canceled even when billing now blocks it; otherwise a billing block
 * replaces the button, and without members there is nobody to offer it to.
 */
export function ownerTransferState(
	data: OwnershipTransferResponse,
	candidates: number
): OwnerTransferState {
	const blocked = data.blocked ?? null;
	if (data.transfer) {
		return { blocked, kind: "pending", transfer: data.transfer };
	}
	if (blocked) {
		return { kind: "blocked", reason: blocked };
	}
	return candidates > 0 ? { kind: "ready" } : { kind: "no-members" };
}

/**
 * The offer waiting for the signed-in member, or null. The API returns
 * one only to the member it is offered to.
 */
export function offerForMe(
	data: OwnershipTransferResponse | undefined
): { blocked: string | null; transfer: OwnershipTransferDto } | null {
	if (!data?.transfer) {
		return null;
	}
	return { blocked: data.blocked ?? null, transfer: data.transfer };
}

function hasCode(error: unknown, code: string): boolean {
	return error instanceof ApiRequestError && error.code === code;
}

/** Billing refused it: refresh, so the reason replaces the button. */
export function isTransferBlocked(error: unknown): boolean {
	return hasCode(error, TRANSFER_BLOCKED);
}

/** The offer is gone: refresh, so the panel stops showing it. */
export function isTransferGone(error: unknown): boolean {
	return hasCode(error, TRANSFER_UNAVAILABLE);
}

/** Whether the typed name confirms the offer (the API trims both). */
export function transferNameMatches(serverName: string, typed: string) {
	const name = serverName.trim();
	return name.length > 0 && typed.trim() === name;
}
