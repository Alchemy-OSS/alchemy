import { z } from "zod";

import { proratedCents } from "./plan-addons";

/**
 * Extra storage on a monthly plan (issue #82): more GB on the server's own
 * disk, sold per GB a month as its own Polar subscription with one seat per
 * GB (as extra memory is, `./plan-addons`). The first purchase is a
 * checkout; more GB later are charged pro rata at once, and the disk grows
 * only after that payment.
 *
 * Off sale: it has no price yet (`PLAN_STORAGE_PRICE` in `./addon-prices`
 * is null) and the `plan-storage` feature is planned (`./release`), so its
 * routes are not mounted and nothing can be bought. The usage-billing add-on
 * `extra-storage` is another product with its own price.
 *
 * What happens when it is reduced or its payment stops: a disk can grow but
 * never shrink, so the GB on the disk stay in use whatever is paid.
 *
 * - The panel never lowers or cancels it; deleting the server ends it.
 * - When less is paid than the disk has (the subscription ended, its payment
 *   failed, or seats were removed in the payment provider's own portal), the
 *   server goes to sleep and does not start until at least the disk's extra
 *   GB are paid again. Nothing is deleted: the disk and every file stay.
 *
 *   GET  /api/servers/:id/plan-storage        -> PlanStorageDto   [owner]
 *   POST /api/servers/:id/plan-storage/quote  PlanStorageInput -> PlanStorageQuote [owner]
 *   PUT  /api/servers/:id/plan-storage        PlanStorageApplyInput -> PlanStorageApplyResult [owner]
 */

/** Fixed id (checkout metadata is matched on it: never rename). */
export const PLAN_STORAGE_ADDON_ID = "plan-storage";

/** `POLAR_PRODUCTS` slug of the product (one seat is one GB). */
export const PLAN_STORAGE_PRODUCT_SLUG = "plan-storage";

/** Extra storage is sold in steps of this many GB. */
export const PLAN_STORAGE_STEP_GB = 10;

/** Most GB of extra storage one server can have. */
export const MAX_PLAN_STORAGE_GB = 500;

/** What decides about a server's extra storage (part of its record). */
export interface PlanStorageAmounts {
	/** Extra GB the disk really has: recorded when it grew, never falls. */
	diskGb: number;
	/** Extra GB paid for. */
	gb: number;
	/** Since when the payment has stopped; null while it is paid. */
	lapsedAt: Date | null;
}

type StoredAmounts = Partial<PlanStorageAmounts> | null | undefined;

/** Extra GB a start puts on the disk: never below what it has already. */
export function planStorageDiskGb(stored: StoredAmounts): number {
	const diskGb = stored?.diskGb ?? 0;
	return stored?.lapsedAt ? diskGb : Math.max(stored?.gb ?? 0, diskGb);
}

/** Whether the disk has more extra GB than are paid: the server must sleep. */
export function planStorageOwed(stored: StoredAmounts): boolean {
	const diskGb = stored?.diskGb ?? 0;
	return (
		diskGb > 0 && (Boolean(stored?.lapsedAt) || (stored?.gb ?? 0) < diskGb)
	);
}

/** Whether paid GB are not on the disk yet (its next start adds them). */
export function planStorageWaiting(stored: StoredAmounts): boolean {
	return !stored?.lapsedAt && (stored?.gb ?? 0) > (stored?.diskGb ?? 0);
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** API error codes of a refused change (the panel shows the message). */
export const PLAN_STORAGE_REFUSALS = [
	"plan_storage_not_offered",
	"plan_storage_needs_monthly_plan",
	"plan_storage_extra_server",
	"plan_storage_unsupported",
	"plan_storage_unpaid",
	"plan_storage_step",
	"plan_storage_no_shrink",
	"plan_storage_retired_plan",
	"plan_storage_limit",
] as const;
export type PlanStorageRefusalCode = (typeof PLAN_STORAGE_REFUSALS)[number];

export interface PlanStorageRefusal {
	code: PlanStorageRefusalCode;
	message: string;
}

/** What a change of the extra storage is checked against. */
export interface PlanStorageCheck {
	/** Price per GB a month; null: no price is set, so nothing is sold. */
	centsPerGb: number | null;
	current: PlanStorageAmounts;
	/** The platform can grow this server's disk, on its own bill. */
	growable: boolean;
	isExtraServer: boolean;
	/** The server itself is on a paid monthly plan (never a trial). */
	monthlyPlan: boolean;
	/** The platform sells extra storage at all. */
	offered: boolean;
	/** The server's plan is still sold with add-ons. */
	planSold: boolean;
	/** A subscription of the storage exists (paid or not). */
	subscribed: boolean;
	targetGb: number;
}

const refuse = (
	code: PlanStorageRefusalCode,
	message: string
): PlanStorageRefusal => ({ code, message });

/** Why the extra storage cannot become `targetGb`, or null when it can. */
export function planStorageRefusal(
	check: PlanStorageCheck
): PlanStorageRefusal | null {
	const { current, targetGb } = check;
	if (!check.offered || check.centsPerGb === null || check.centsPerGb <= 0) {
		return refuse(
			"plan_storage_not_offered",
			"Extra storage is not sold on this platform"
		);
	}
	if (check.isExtraServer) {
		return refuse(
			"plan_storage_extra_server",
			"This is an extra server of another server, so it cannot take extra storage"
		);
	}
	if (!check.monthlyPlan) {
		return refuse(
			"plan_storage_needs_monthly_plan",
			"Extra storage needs a paid monthly plan"
		);
	}
	if (!check.growable) {
		return refuse(
			"plan_storage_unsupported",
			"The disk of this server cannot be made larger"
		);
	}
	if (check.subscribed && current.lapsedAt) {
		return refuse(
			"plan_storage_unpaid",
			"The last payment of the extra storage failed. Pay it in the billing portal first"
		);
	}
	// Paying again for exactly what the disk has is always possible.
	const renews = planStorageOwed(current) && targetGb === current.diskGb;
	if (
		!Number.isInteger(targetGb) ||
		targetGb < 0 ||
		(targetGb % PLAN_STORAGE_STEP_GB !== 0 && !renews)
	) {
		return refuse(
			"plan_storage_step",
			`Extra storage is sold in steps of ${PLAN_STORAGE_STEP_GB} GB`
		);
	}
	if (targetGb < Math.max(current.gb, current.diskGb)) {
		return refuse(
			"plan_storage_no_shrink",
			"A disk can grow but never shrink, so extra storage cannot be reduced"
		);
	}
	if (renews || targetGb === current.gb) {
		return null;
	}
	if (!check.planSold) {
		return refuse(
			"plan_storage_retired_plan",
			"This plan is no longer sold: move to a current plan to add storage"
		);
	}
	if (targetGb > MAX_PLAN_STORAGE_GB) {
		return refuse(
			"plan_storage_limit",
			`A server can have at most ${MAX_PLAN_STORAGE_GB} GB of extra storage`
		);
	}
	return null;
}

// ---------------------------------------------------------------------------
// API shapes
// ---------------------------------------------------------------------------

export const PlanStorageInputSchema = z.object({
	/** Extra GB in total after the change (not the GB to add). */
	storageGb: z.number().int().min(0).max(100_000),
});
export type PlanStorageInput = z.infer<typeof PlanStorageInputSchema>;

export const PlanStorageApplyInputSchema = PlanStorageInputSchema.extend({
	/** The quote's `dueNowCents` the owner confirmed. */
	acceptedDueNowCents: z.number().int(),
});
export type PlanStorageApplyInput = z.infer<typeof PlanStorageApplyInputSchema>;

/**
 * How a change is paid:
 * - "none": nothing changes;
 * - "checkout": the first GB, paid now for a full month in a checkout;
 * - "charge_now": the pro rata difference, charged at once to the payment
 *   method of the subscription.
 */
export const PlanStorageChargeKindSchema = z.enum([
	"none",
	"checkout",
	"charge_now",
]);
export type PlanStorageChargeKind = z.infer<typeof PlanStorageChargeKindSchema>;

export const PlanStorageQuoteSchema = z.object({
	afterGb: z.number().int(),
	beforeGb: z.number().int(),
	/** Cents charged for this change now, before tax. */
	dueNowCents: z.number().int(),
	kind: PlanStorageChargeKindSchema,
	/** Price of all the extra storage a month after the change, in cents. */
	monthlyCents: z.number().int(),
	/** End of the period the pro rata amount runs to; null without one. */
	periodEnd: z.string().nullable(),
	/** The server restarts once, so its disk can grow. */
	restarts: z.boolean(),
});
export type PlanStorageQuote = z.infer<typeof PlanStorageQuoteSchema>;

export const PlanStorageDtoSchema = z.object({
	/** More can be added now. */
	available: z.boolean(),
	/** Extra GB on the disk now. */
	diskGb: z.number().int(),
	/** Extra GB paid for. */
	gb: z.number().int(),
	/** GB of storage the plan itself includes. */
	includedGb: z.number().int(),
	maxGb: z.number().int(),
	/** Least extra GB a change can set (a disk never shrinks). */
	minGb: z.number().int(),
	/** Price of the extra storage a month now, in cents. */
	monthlyCents: z.number().int(),
	/** Price per GB a month in cents; null: not sold. */
	monthlyCentsPerGb: z.number().int().nullable(),
	/** The platform sells it for this server. */
	offered: z.boolean(),
	/** "due": the server sleeps until the storage is paid again. */
	payment: z.enum(["none", "paid", "due"]),
	/** A checkout was opened and is not paid yet. */
	pendingCheckout: z.boolean(),
	periodEnd: z.string().nullable(),
	/** "waiting": paid GB are added to the disk at the next start. */
	resize: z.enum(["done", "waiting"]),
	stepGb: z.number().int(),
	/** Plain sentence when nothing can be added; null when it can. */
	unavailableReason: z.string().nullable(),
});
export type PlanStorageDto = z.infer<typeof PlanStorageDtoSchema>;

export const PlanStorageApplyResultSchema = z.object({
	/** Polar checkout to pay (null: paid already, or nothing to pay). */
	checkoutUrl: z.string().nullable(),
	state: PlanStorageDtoSchema,
});
export type PlanStorageApplyResult = z.infer<
	typeof PlanStorageApplyResultSchema
>;

/** What a change to `targetGb` costs now; the change is checked before. */
export function quotePlanStorage(input: {
	centsPerGb: number;
	currentGb: number;
	now: Date;
	/** End of the subscription's paid period; null without a subscription. */
	periodEnd: Date | null;
	restarts: boolean;
	targetGb: number;
}): PlanStorageQuote {
	const { centsPerGb, currentGb, periodEnd, targetGb } = input;
	const monthlyCents = targetGb * centsPerGb;
	const quote = {
		afterGb: targetGb,
		beforeGb: currentGb,
		monthlyCents,
		periodEnd: periodEnd?.toISOString() ?? null,
	};
	if (targetGb === currentGb) {
		return { ...quote, dueNowCents: 0, kind: "none", restarts: input.restarts };
	}
	if (!periodEnd) {
		return {
			...quote,
			dueNowCents: monthlyCents,
			kind: "checkout",
			restarts: input.restarts,
		};
	}
	return {
		...quote,
		dueNowCents: proratedCents({
			afterMonthlyCents: monthlyCents,
			beforeMonthlyCents: currentGb * centsPerGb,
			now: input.now,
			periodEnd,
		}),
		kind: "charge_now",
		restarts: input.restarts,
	};
}
