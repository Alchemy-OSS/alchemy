import type {
	PlanStorageDto,
	PlanStorageQuote,
} from "@alchemy/shared/plan-storage";
import { formatCents } from "@alchemy/shared/plans";
import { isReleased } from "@alchemy/shared/release";

import { queryKeys } from "@/lib/query-keys";

/**
 * Pure helpers of the extra storage card (#82). Prices come from the API's
 * quote, never computed here.
 */

/** Off sale until it has a price: the card asks and shows nothing. */
export const PLAN_STORAGE_RELEASED = isReleased("plan-storage");

export const planStorageKey = (id: string) =>
	[...queryKeys.server(id), "plan-storage"] as const;
export const planStorageQuoteKey = (id: string, storageGb: number) =>
	[...planStorageKey(id), "quote", storageGb] as const;

/** Whether the card shows: sold for this server, or the server has some. */
export function showPlanStorage(dto: PlanStorageDto): boolean {
	return dto.offered || dto.gb > 0 || dto.diskGb > 0;
}

/** Extra GB the stepper starts at: what is paid, or what must be paid. */
export function startGb(dto: PlanStorageDto): number {
	return Math.max(dto.gb, dto.minGb);
}

/** The next amount up: whole steps, never above the most that is sold. */
export function stepUp(dto: PlanStorageDto, gb: number): number {
	const next = (Math.floor(gb / dto.stepGb) + 1) * dto.stepGb;
	return next > dto.maxGb ? gb : next;
}

/** The next amount down: never below what the disk has already. */
export function stepDown(dto: PlanStorageDto, gb: number): number {
	const next = (Math.ceil(gb / dto.stepGb) - 1) * dto.stepGb;
	return Math.max(dto.minGb, next);
}

/** Whether the owner can review this amount. */
export function canReview(dto: PlanStorageDto, gb: number): boolean {
	return dto.available && gb !== dto.gb;
}

/** Price of one GB, and what the plan includes. */
export function storageSummary(dto: PlanStorageDto): string {
	const included = `${dto.includedGb} GB included in the plan`;
	return dto.monthlyCentsPerGb === null
		? included
		: `${formatCents(dto.monthlyCentsPerGb)} per GB a month, ${included}`;
}

/** What the owner should know about the storage now; null: nothing. */
export function storageNotice(dto: PlanStorageDto): string | null {
	if (dto.payment === "due") {
		return `The extra storage is not paid. Your files are kept, and the server can start again once ${dto.minGb} GB are paid.`;
	}
	if (dto.pendingCheckout) {
		return "A checkout for extra storage is open and unpaid. The storage is added as soon as Polar confirms the payment.";
	}
	if (dto.resize === "waiting") {
		return `${dto.gb - dto.diskGb} GB are paid and not on the disk yet. They are added when the server next starts.`;
	}
	return null;
}

/** Paid GB a running server could put on its disk now, free of charge. */
export function canRetryResize(dto: PlanStorageDto): boolean {
	return dto.resize === "waiting" && dto.payment === "paid";
}

function dateLabel(iso: string | null, timeZone: string): string {
	if (!iso) {
		return "the end of the period";
	}
	return new Intl.DateTimeFormat("en", {
		day: "numeric",
		month: "short",
		timeZone,
		year: "numeric",
	}).format(new Date(iso));
}

/** What is paid now, in one sentence. */
export function storageDueText(
	quote: PlanStorageQuote,
	timeZone: string
): string {
	const due = formatCents(quote.dueNowCents);
	if (quote.kind === "checkout") {
		return `${due} to pay now at checkout, for the first month`;
	}
	if (quote.kind === "charge_now") {
		return `${due} charged now, pro rata until ${dateLabel(quote.periodEnd, timeZone)}`;
	}
	return "Nothing is charged";
}

/** The change and its price a month. */
export function storageChangeText(quote: PlanStorageQuote): string {
	const monthly = formatCents(quote.monthlyCents);
	return `${quote.beforeGb} GB to ${quote.afterGb} GB of extra storage, then ${monthly} a month.`;
}

/** Label of the confirm button. */
export function storageConfirmLabel(quote: PlanStorageQuote): string {
	if (quote.kind === "checkout") {
		return "Continue to checkout";
	}
	if (quote.kind === "charge_now") {
		return `Pay ${formatCents(quote.dueNowCents)}`;
	}
	return "Confirm";
}
