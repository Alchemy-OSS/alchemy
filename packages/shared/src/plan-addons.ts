import { z } from "zod";

import { addonHourlyCents, EXTRA_MEMORY_PRICE } from "./addon-prices";
import type { BillingMode } from "./billing-mode";
import { GameIdSchema } from "./games";
import { planInLocation } from "./location-prices";
import type { LocationId } from "./locations";
import {
	isFlatPricePlan,
	PLAN_LIST,
	type Plan,
	planTakesAddons,
	planZoneSlug,
	priceZoneOf,
} from "./plans";

/**
 * Add-ons of a server's plan (plan add-ons): extra memory, sold per GB a
 * month, and extra servers, each a copy of the server's plan (same game,
 * plan and price zone) at the plan's own monthly price.
 *
 * - Monthly plans (subscription billing): each add-on is its own Polar
 *   subscription with one seat per unit (one GB, one server). The first
 *   unit is bought through a checkout; later changes move the seat count
 *   and Polar adds the prorated difference to the next invoice (a credit
 *   for a removal). Removing the last unit ends the subscription and the
 *   unused part of the period is refunded.
 * - Hourly billing: extra memory is billed per GB and running hour
 *   (monthly price / 730) on the server's own invoice. Extra servers are
 *   not sold: an hourly owner simply creates another server.
 * - Billing off: allowed, nothing is charged.
 *
 * Every number here is pure, so the panel shows the same prices and
 * prorated amounts the API charges.
 *
 *   GET  /api/servers/:id/plan-addons          -> PlanAddonsDto       [owner]
 *   POST /api/servers/:id/plan-addons/quote    PlanAddonsInput -> PlanAddonsQuote [owner]
 *   PUT  /api/servers/:id/plan-addons          PlanAddonsApplyInput -> PlanAddonsApplyResult [owner]
 */

/** Fixed ids (Polar products and meters are named after them: never rename). */
export const EXTRA_MEMORY_ADDON_ID = "extra-memory";
export const EXTRA_SERVERS_ADDON_ID = "extra-servers";
export const PLAN_ADDON_IDS = [
	EXTRA_MEMORY_ADDON_ID,
	EXTRA_SERVERS_ADDON_ID,
] as const;
export type PlanAddonId = (typeof PLAN_ADDON_IDS)[number];

/** Extra memory is sold in whole GB. */
export const EXTRA_MEMORY_STEP_GB = 1;

/** Most extra servers one server may carry (a server plus 4 copies). */
export const MAX_EXTRA_SERVERS = 4;

/** What a server carries. */
export interface PlanAddons {
	extraMemoryGb: number;
	extraServers: number;
}

export const NO_PLAN_ADDONS: PlanAddons = { extraMemoryGb: 0, extraServers: 0 };

/** Price of extra memory per GB a month, in cents (US$5.49). */
export function extraMemoryMonthlyCentsPerGb(): number {
	return EXTRA_MEMORY_PRICE.monthlyCents;
}

/** Price of extra memory per GB and running hour, in cents (monthly / 730). */
export function extraMemoryHourlyCentsPerGb(): number {
	return addonHourlyCents(EXTRA_MEMORY_PRICE);
}

/** Price of one extra server a month: the plan's own price in the location's zone. */
export function extraServerMonthlyCents(
	plan: Plan,
	location: LocationId
): number {
	return planInLocation(plan, location).priceMonthlyCents;
}

/** Monthly price of the add-ons of a server, in cents. */
export function planAddonsMonthlyCents(
	plan: Plan,
	location: LocationId,
	addons: PlanAddons
): number {
	return (
		addons.extraMemoryGb * extraMemoryMonthlyCentsPerGb() +
		addons.extraServers * extraServerMonthlyCents(plan, location)
	);
}

/**
 * The next plan with more memory in the plan's own lineup, v9 or before
 * (null for the largest): the plan extra memory must stay cheaper than.
 */
export function nextLargerPlan(
	plan: Plan,
	plans: readonly Plan[] = PLAN_LIST
): Plan | null {
	const flat = isFlatPricePlan(plan.id);
	const larger = plans
		.filter(
			(candidate) =>
				candidate.memoryMb > plan.memoryMb &&
				isFlatPricePlan(candidate.id) === flat &&
				planTakesAddons(candidate)
		)
		.sort((a, b) => a.memoryMb - b.memoryMb);
	return larger[0] ?? null;
}

/**
 * Most GB of extra memory a plan can take in a location: the most at
 * which the plan plus its extra memory still costs less, and has less
 * memory, than the next larger plan (a bigger plan stays the better
 * deal). 0 for a retired plan, for the largest plan (no larger shared
 * machine to move to) and for the v9 plans (their hosts have fixed sizes).
 */
export function extraMemoryMaxGb(
	plan: Plan,
	location: LocationId,
	plans: readonly Plan[] = PLAN_LIST
): number {
	const next =
		planTakesAddons(plan) && !isFlatPricePlan(plan.id)
			? nextLargerPlan(plan, plans)
			: null;
	if (!next) {
		return 0;
	}
	const ownPrice = planInLocation(plan, location).priceMonthlyCents;
	const nextPrice = planInLocation(next, location).priceMonthlyCents;
	const perGb = extraMemoryMonthlyCentsPerGb();
	const byPrice = Math.ceil((nextPrice - ownPrice) / perGb) - 1;
	const byMemory = Math.ceil((next.memoryMb - plan.memoryMb) / 1024) - 1;
	return Math.max(0, Math.min(byPrice, byMemory));
}

// ---------------------------------------------------------------------------
// Proration
// ---------------------------------------------------------------------------

/** Start of a monthly period that ends at `periodEnd` (one calendar month earlier). */
export function monthlyPeriodStart(periodEnd: Date): Date {
	const start = new Date(periodEnd.getTime());
	const day = start.getUTCDate();
	// Day 1 first, so a 31st never rolls over into the month after.
	start.setUTCDate(1);
	start.setUTCMonth(start.getUTCMonth() - 1);
	const daysInMonth = new Date(
		Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)
	).getUTCDate();
	start.setUTCDate(Math.min(day, daysInMonth));
	return start;
}

/** Share of a monthly period still to run at `now` (0 to 1). */
export function remainingShare(periodEnd: Date, now: Date): number {
	const start = monthlyPeriodStart(periodEnd).getTime();
	const end = periodEnd.getTime();
	if (end <= start) {
		return 0;
	}
	const share = (end - now.getTime()) / (end - start);
	return Math.min(1, Math.max(0, share));
}

/**
 * Pro rata amount of a change of a monthly price in the middle of its
 * period, in whole cents: positive is a charge, negative a credit. Nothing
 * once the period has ended.
 */
export function proratedCents(input: {
	afterMonthlyCents: number;
	beforeMonthlyCents: number;
	now: Date;
	periodEnd: Date;
}): number {
	const delta = input.afterMonthlyCents - input.beforeMonthlyCents;
	const amount = Math.round(delta * remainingShare(input.periodEnd, input.now));
	// Avoid -0 in answers.
	return amount === 0 ? 0 : amount;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** API error codes of a refused change (the panel shows the message). */
export const PLAN_ADDON_REFUSALS = [
	"plan_addon_trial",
	"plan_addon_extra_server",
	"plan_addon_step",
	"plan_addon_retired_plan",
	"plan_addon_limit",
	"plan_addon_needs_monthly_plan",
	"plan_addon_not_offered",
] as const;
export type PlanAddonRefusalCode = (typeof PLAN_ADDON_REFUSALS)[number];

export interface PlanAddonRefusal {
	code: PlanAddonRefusalCode;
	message: string;
}

/** What a change is checked against. */
export interface PlanAddonsCheck {
	current: PlanAddons;
	/** The server is itself an extra server of another server. */
	isExtraServer: boolean;
	location: LocationId;
	plan: Plan;
	platformMode: BillingMode;
	/** The server's own billing mode. */
	serverMode: "free" | "subscription" | "usage";
	target: PlanAddons;
	trial: boolean;
}

function wholeAtLeastZero(value: number): boolean {
	return Number.isInteger(value) && value >= 0;
}

/**
 * Why a change of a server's plan add-ons is refused, or null when it is
 * allowed. Removing is always allowed (except on a trial or an extra
 * server, which never have any); adding needs a sellable plan, room under
 * the limits and a way to bill it.
 */
export function planAddonsRefusal(
	check: PlanAddonsCheck
): PlanAddonRefusal | null {
	const { current, plan, target } = check;
	if (check.trial) {
		return {
			code: "plan_addon_trial",
			message: "Extra memory and extra servers need a paid plan",
		};
	}
	if (check.isExtraServer) {
		return {
			code: "plan_addon_extra_server",
			message:
				"This is an extra server of another server: change its add-ons on the main server",
		};
	}
	if (
		!(
			wholeAtLeastZero(target.extraMemoryGb) &&
			wholeAtLeastZero(target.extraServers)
		) ||
		target.extraMemoryGb % EXTRA_MEMORY_STEP_GB !== 0
	) {
		return {
			code: "plan_addon_step",
			message:
				"Extra memory is sold in whole GB and extra servers one at a time",
		};
	}
	const addsMemory = target.extraMemoryGb > current.extraMemoryGb;
	const addsServers = target.extraServers > current.extraServers;
	if (!(addsMemory || addsServers)) {
		return null;
	}
	if (!planTakesAddons(plan)) {
		return {
			code: "plan_addon_retired_plan",
			message: `The ${plan.name} plan is no longer sold: move to a current plan to add more`,
		};
	}
	const maxGb = extraMemoryMaxGb(plan, check.location);
	if (addsMemory && target.extraMemoryGb > maxGb) {
		return {
			code: "plan_addon_limit",
			message:
				maxGb === 0
					? `The ${plan.name} plan cannot take extra memory`
					: `The ${plan.name} plan takes at most ${maxGb} GB of extra memory; a larger plan is cheaper beyond that`,
		};
	}
	if (addsServers && target.extraServers > MAX_EXTRA_SERVERS) {
		return {
			code: "plan_addon_limit",
			message: `A server can have at most ${MAX_EXTRA_SERVERS} extra servers`,
		};
	}
	if (addsServers && check.serverMode === "usage") {
		return {
			code: "plan_addon_needs_monthly_plan",
			message:
				"Extra servers come with monthly plans. With hourly billing, create another server instead",
		};
	}
	// Billing on: only a server billed the platform's way can carry them (a
	// free server has no bill, an older server billed the other way cannot
	// take a line of this kind).
	if (
		check.platformMode !== "disabled" &&
		check.serverMode !== check.platformMode
	) {
		return {
			code: "plan_addon_not_offered",
			message: "This server has no plan to add these to",
		};
	}
	return null;
}

// ---------------------------------------------------------------------------
// API shapes
// ---------------------------------------------------------------------------

export const PlanAddonsInputSchema = z.object({
	extraMemoryGb: z.number().int().min(0).max(64),
	extraServers: z.number().int().min(0).max(MAX_EXTRA_SERVERS),
	/** Extra servers deleted by a lower count (exactly as many as it removes). */
	removeServerIds: z
		.array(z.string().min(1))
		.max(MAX_EXTRA_SERVERS)
		.default([]),
});
export type PlanAddonsInput = z.input<typeof PlanAddonsInputSchema>;

export const PlanAddonsApplyInputSchema = PlanAddonsInputSchema.extend({
	/** The quote's `dueNowCents` the owner confirmed. */
	acceptedDueNowCents: z.number().int(),
});
export type PlanAddonsApplyInput = z.input<typeof PlanAddonsApplyInputSchema>;

/**
 * How one add-on's change is paid:
 * - "none": nothing changes;
 * - "free": billing is off, nothing is charged;
 * - "hourly": billed per running hour from now (hourly billing);
 * - "checkout": the first unit, paid now for a full month in a checkout;
 * - "next_invoice": the prorated difference lands on the next invoice
 *   (a negative amount is a credit);
 * - "refund": the last unit is removed and the unused part refunded.
 */
export const PlanAddonChargeKindSchema = z.enum([
	"none",
	"free",
	"hourly",
	"checkout",
	"next_invoice",
	"refund",
]);
export type PlanAddonChargeKind = z.infer<typeof PlanAddonChargeKindSchema>;

export const PlanAddonQuoteLineSchema = z.object({
	addonId: z.enum(PLAN_ADDON_IDS),
	afterQuantity: z.number().int(),
	beforeQuantity: z.number().int(),
	/** Cents charged (positive) or credited (negative) for this change. */
	dueNowCents: z.number().int(),
	kind: PlanAddonChargeKindSchema,
	/** Change of the monthly price, in cents. */
	monthlyChangeCents: z.number().int(),
	/** End of the add-on's current period (null: no period yet). */
	periodEnd: z.string().nullable(),
});
export type PlanAddonQuoteLine = z.infer<typeof PlanAddonQuoteLineSchema>;

export const PlanAddonsQuoteSchema = z.object({
	after: z.object({
		extraMemoryGb: z.number().int(),
		extraServers: z.number().int(),
		monthlyCents: z.number().int(),
	}),
	before: z.object({
		extraMemoryGb: z.number().int(),
		extraServers: z.number().int(),
		monthlyCents: z.number().int(),
	}),
	/** Sum of the lines: what the owner confirms. */
	dueNowCents: z.number().int(),
	/** Price per running hour after the change (hourly billing), else 0. */
	hourlyCents: z.number(),
	lines: z.array(PlanAddonQuoteLineSchema),
});
export type PlanAddonsQuote = z.infer<typeof PlanAddonsQuoteSchema>;

const AddonAvailabilitySchema = z.object({
	available: z.boolean(),
	/**
	 * The platform sells this add-on for the server's plan and region (its
	 * Polar product or meter exists, billing is on). The panel lists only
	 * offered add-ons and ones the server already has. Absent from older
	 * APIs (= offered).
	 */
	offered: z.boolean().optional(),
	/** Plain sentence when it cannot be added; null when it can. */
	unavailableReason: z.string().nullable(),
});

export const PlanAddonsDtoSchema = z.object({
	billing: z.enum(["subscription", "usage", "none"]),
	extraMemory: AddonAvailabilitySchema.extend({
		gb: z.number().int(),
		hourlyCentsPerGb: z.number(),
		maxGb: z.number().int(),
		monthlyCentsPerGb: z.number().int(),
		periodEnd: z.string().nullable(),
		stepGb: z.number().int(),
	}),
	/** Id of the main server when this server is one of its extra servers. */
	extraServerOf: z.string().nullable(),
	extraServers: AddonAvailabilitySchema.extend({
		count: z.number().int(),
		max: z.number().int(),
		monthlyCentsEach: z.number().int(),
		periodEnd: z.string().nullable(),
		servers: z.array(
			z.object({ id: z.string(), name: z.string(), status: z.string() })
		),
	}),
	/** Monthly price of the add-ons now, in cents. */
	monthlyCents: z.number().int(),
	/** A checkout was opened and is not paid yet. */
	pendingCheckout: z.boolean(),
});
export type PlanAddonsDto = z.infer<typeof PlanAddonsDtoSchema>;

export const PlanAddonsApplyResultSchema = z.object({
	/** Polar checkout to pay the first unit (null: applied already). */
	checkoutUrl: z.string().nullable(),
	state: PlanAddonsDtoSchema,
});
export type PlanAddonsApplyResult = z.infer<typeof PlanAddonsApplyResultSchema>;

// ---------------------------------------------------------------------------
// Extra servers and Polar products
// ---------------------------------------------------------------------------

/**
 * `POLAR_PRODUCTS` slug of the extra-server product of a plan in a
 * location: the same zone slug as the plan's own product (`planZoneSlug`)
 * with this prefix. One seat is one extra server, so the product's price
 * is the plan's price in that zone.
 */
export function extraServerProductSlug(
	plan: Plan,
	location: LocationId
): string {
	return `extra-server-${planZoneSlug(plan, priceZoneOf(location).id)}`;
}

/** `POLAR_PRODUCTS` slug of the extra memory product (one seat is one GB). */
export const EXTRA_MEMORY_PRODUCT_SLUG = "extra-memory";

/**
 * `POST /api/servers/:id/plan-addons/servers`: create one of the extra
 * servers the server has paid for. It runs the server's own plan in the
 * server's location; the game is the owner's choice.
 */
export const CreateExtraServerInputSchema = z.object({
	/** The caller accepts the game's EULA (as when creating any server). */
	acceptEula: z.literal(true).optional(),
	gameId: GameIdSchema,
	name: z.string().trim().min(2).max(48),
	variables: z.record(z.string(), z.string()).default({}),
});
export type CreateExtraServerInput = z.input<
	typeof CreateExtraServerInputSchema
>;
