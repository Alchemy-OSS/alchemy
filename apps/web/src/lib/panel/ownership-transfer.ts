import type {
	OwnershipTransferDto,
	OwnershipTransferResponse,
	TransferOutcome,
	TransferPayment,
} from "@alchemy/shared/ownership-transfer";
import type { MemberDto } from "@alchemy/shared/permissions";

import { ApiRequestError } from "@/lib/api-request";
import { formatRate } from "@/lib/format";

/**
 * Settings → Members: handing the server to another member. The owner
 * offers it to an accepted member and can cancel; that member accepts or
 * declines on their own Settings tab. When billing blocks it, the API's
 * reason replaces the button. A paid server moves once that member has
 * paid for it with their own billing (`payment` on the offer).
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

/** The price of a paid offer: "$12.00/month" or "$0.018/hour". */
export function transferPriceLabel(payment: TransferPayment): string {
	return `${formatRate(payment.amountCents)}/${payment.interval}`;
}

/** Whether the target's checkout is open and the payment not confirmed yet. */
export function awaitingTransferPayment(
	transfer: Pick<OwnershipTransferDto, "payment"> | null | undefined
): boolean {
	return transfer?.payment?.status === "awaiting_payment";
}

/** What the owner reads about a pending offer (without the expiry). */
export function ownerPendingText(transfer: OwnershipTransferDto): string {
	const who = `${transfer.toName} (${transfer.toEmail})`;
	const { payment } = transfer;
	if (!payment) {
		return `Waiting for ${who} to accept.`;
	}
	if (payment.status === "awaiting_payment") {
		return `Waiting for ${who} to pay. The server moves to them once their payment goes through, and your billing for it ends then.`;
	}
	return `Waiting for ${who} to accept and pay ${transferPriceLabel(payment)} with their own billing.`;
}

/** What the member it is offered to reads about paying for it. */
export function offerPaymentText(payment: TransferPayment): string {
	if (payment.status === "awaiting_payment") {
		return "Your checkout is open. The server becomes yours as soon as the payment goes through.";
	}
	return payment.kind === "subscription"
		? `You pay ${transferPriceLabel(payment)} with your own subscription, starting today. The server becomes yours once the payment goes through.`
		: `The server is billed to your account by the hour (${transferPriceLabel(payment)} while it runs), starting when it becomes yours. If you have no usage billing yet, you add a payment method first.`;
}

/**
 * How the last handover ended, from the viewer's side: the owner's view
 * (the new owner after a completed one, the old owner otherwise) or a
 * member's (the old owner after a completed one, the target otherwise).
 * `when` is the formatted time ("2 hours ago").
 */
export function transferOutcomeText(
	outcome: TransferOutcome,
	view: "owner" | "member",
	when: string
): string {
	const owner = view === "owner";
	switch (outcome.status) {
		case "completed":
			return owner
				? `You became the owner ${when}.`
				: `You handed this server to ${outcome.toName} ${when}.`;
		case "canceled":
			return owner
				? `You canceled the offer to ${outcome.toName} ${when}.`
				: `The offer to make you the owner was canceled ${when}.`;
		case "declined":
			return owner
				? `${outcome.toName} declined the offer ${when}.`
				: `You declined the offer ${when}.`;
		default:
			return owner
				? `The offer to ${outcome.toName} expired ${when}.`
				: `The offer to make you the owner expired ${when}.`;
	}
}
