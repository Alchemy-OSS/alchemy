import {
	EXTRA_MEMORY_ADDON_ID,
	EXTRA_SERVERS_ADDON_ID,
	extraMemoryHourlyCentsPerGb,
	extraMemoryMonthlyCentsPerGb,
	extraServerMonthlyCents,
	type PlanAddonChargeKind,
	type PlanAddonId,
	type PlanAddonQuoteLine,
	type PlanAddons,
	type PlanAddonsQuote,
	planAddonsMonthlyCents,
	proratedCents,
} from "@alchemy/shared/plan-addons";
import type { LocationId, Plan } from "@alchemy/shared/plans";

/** How the server's add-ons are billed: its own subscription, hours, or not at all. */
export type PlanAddonsBilling = "free" | "subscription" | "usage";

export interface QuoteInput {
	after: PlanAddons;
	before: PlanAddons;
	billing: PlanAddonsBilling;
	location: LocationId;
	memoryPeriodEnd: Date | null;
	/** The add-on has a live Polar subscription (a seat change, not a checkout). */
	memorySubscribed: boolean;
	/** Cents that wait for the next invoice of the add-on (`addonMoney`). */
	memoryWaitingCents?: number;
	now: Date;
	plan: Plan;
	serversPeriodEnd: Date | null;
	serversSubscribed: boolean;
	serversWaitingCents?: number;
}

interface LineInput {
	addonId: PlanAddonId;
	after: number;
	before: number;
	billing: PlanAddonsBilling;
	now: Date;
	periodEnd: Date | null;
	subscribed: boolean;
	unitCents: number;
	waitingCents: number;
}

function chargeKind(input: LineInput): PlanAddonChargeKind {
	if (input.after === input.before) {
		return "none";
	}
	if (input.billing === "free") {
		return "free";
	}
	if (input.billing === "usage") {
		return "hourly";
	}
	if (input.before === 0 || !input.subscribed) {
		return "checkout";
	}
	return input.after === 0 ? "refund" : "next_invoice";
}

/** One add-on's line: what changes and what is due now (pro rata mid-cycle). */
function quoteLine(input: LineInput): PlanAddonQuoteLine {
	let kind = chargeKind(input);
	const monthlyChangeCents = (input.after - input.before) * input.unitCents;
	let dueNowCents = 0;
	if (kind === "checkout") {
		// The first unit starts a new month, paid in full in the checkout.
		dueNowCents = input.after * input.unitCents;
	} else if (
		(kind === "next_invoice" || kind === "refund") &&
		input.periodEnd
	) {
		dueNowCents = proratedCents({
			afterMonthlyCents: input.after * input.unitCents,
			beforeMonthlyCents: input.before * input.unitCents,
			now: input.now,
			periodEnd: input.periodEnd,
		});
	}
	if (kind === "refund") {
		// Earlier changes of this period that are not invoiced yet count too:
		// what is left to pay goes on the add-on's last invoice.
		dueNowCents += input.waitingCents;
		kind = dueNowCents > 0 ? "next_invoice" : "refund";
	}
	return {
		addonId: input.addonId,
		afterQuantity: input.after,
		beforeQuantity: input.before,
		dueNowCents,
		kind,
		monthlyChangeCents,
		periodEnd:
			kind === "checkout" ? null : (input.periodEnd?.toISOString() ?? null),
	};
}

/**
 * What a change of a server's plan add-ons costs: one line per add-on and
 * the total the owner confirms. Pure: the panel and the API read the same
 * numbers.
 */
export function quotePlanAddons(input: QuoteInput): PlanAddonsQuote {
	const { after, before, billing, location, now, plan } = input;
	const lines = [
		quoteLine({
			addonId: EXTRA_MEMORY_ADDON_ID,
			after: after.extraMemoryGb,
			before: before.extraMemoryGb,
			billing,
			now,
			periodEnd: input.memoryPeriodEnd,
			subscribed: input.memorySubscribed,
			unitCents: extraMemoryMonthlyCentsPerGb(),
			waitingCents: input.memoryWaitingCents ?? 0,
		}),
		quoteLine({
			addonId: EXTRA_SERVERS_ADDON_ID,
			after: after.extraServers,
			before: before.extraServers,
			billing,
			now,
			periodEnd: input.serversPeriodEnd,
			subscribed: input.serversSubscribed,
			unitCents: extraServerMonthlyCents(plan, location),
			waitingCents: input.serversWaitingCents ?? 0,
		}),
	];
	const monthly = (addons: PlanAddons) =>
		billing === "free" ? 0 : planAddonsMonthlyCents(plan, location, addons);
	return {
		after: { ...after, monthlyCents: monthly(after) },
		before: { ...before, monthlyCents: monthly(before) },
		dueNowCents: lines.reduce((sum, line) => sum + line.dueNowCents, 0),
		hourlyCents:
			billing === "usage"
				? after.extraMemoryGb * extraMemoryHourlyCentsPerGb()
				: 0,
		lines,
	};
}
