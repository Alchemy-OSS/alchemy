import {
	type CostAssumptions,
	grossMargin,
	HOURS_PER_MONTH,
	type MarginPair,
	MIN_SELLABLE_MARGIN,
	netMargin,
} from "./economics";
import { hetznerVolumeGb } from "./hetzner-offers";
import type { Plan, PlanId } from "./plans";

/**
 * Money review #3: the margin of a usage server at its monthly cap when
 * it wakes often. Hetzner bills a VM per started hour and caps one VM at
 * its monthly price, but every wake creates a new VM, so a server that
 * sleeps and wakes all month never reaches Hetzner's monthly cap and pays
 * a started hour on every VM. The customer's usage bill stops at the plan's
 * monthly price, so this is the cost the cap has to cover.
 *
 * The month modelled is the most a capped customer can use: the server is
 * on all month, split into `wakesPerDay` sessions a day, each a new VM
 * (and primary IPv4). Each VM lifetime ends on average half way into a
 * started hour ({@link EXPECTED_ROUND_UP_HOURS}); the worst case is close
 * to a whole hour per wake. With no wakes it is one VM all month, at
 * Hetzner's monthly price. The Volume exists all month either way.
 *
 * Costs come from the snapshot passed in: `COST_ASSUMPTIONS` (Europe) holds
 * Helsinki's prices since pricing v3, where new Europe servers are placed.
 */

/** Wakes a day the review asked for (0, 4, 12 and 24). */
export const WAKES_PER_DAY_SCENARIOS: readonly number[] = [0, 4, 12, 24];

/** Started-hour waste of one VM lifetime, on average. */
export const EXPECTED_ROUND_UP_HOURS = 0.5;

/** Started-hour waste of one VM lifetime, at worst (just past an hour). */
export const WORST_ROUND_UP_HOURS = 1;

const DAYS_PER_MONTH = HOURS_PER_MONTH / 24;

/** VM hours Hetzner bills in the modelled month. */
export function billedVmHours(
	wakesPerDay: number,
	roundUpHours: number = EXPECTED_ROUND_UP_HOURS
): number {
	return (
		HOURS_PER_MONTH + Math.max(0, wakesPerDay) * DAYS_PER_MONTH * roundUpHours
	);
}

/** Hetzner's cost of a plan's modelled month at the cap, in cents. */
export function cappedMonthCostCents(
	plan: Pick<Plan, "hetznerServerType" | "id" | "volumeGb">,
	assumptions: CostAssumptions,
	wakesPerDay: number,
	roundUpHours: number = EXPECTED_ROUND_UP_HOURS
): number {
	const server = assumptions.serverTypes[plan.hetznerServerType];
	if (!server) {
		throw new Error(
			`No cost for server type ${plan.hetznerServerType} (plan ${plan.id})`
		);
	}
	const volume = hetznerVolumeGb(plan) * assumptions.volumeGbMonthlyCents;
	if (wakesPerDay <= 0) {
		return server.monthlyCents + assumptions.primaryIpv4MonthlyCents + volume;
	}
	const ipHourly = assumptions.primaryIpv4MonthlyCents / HOURS_PER_MONTH;
	return (
		(server.hourlyCents + ipHourly) * billedVmHours(wakesPerDay, roundUpHours) +
		volume
	);
}

/** The margin of one plan at its cap with a number of wakes a day. */
export interface CapChurnMargin extends MarginPair {
	costCents: number;
	planId: PlanId;
	/** At or above `MIN_SELLABLE_MARGIN` (gross). */
	sellable: boolean;
	wakesPerDay: number;
}

/**
 * Margins at the cap (the plan's monthly price, one Polar invoice) for
 * each plan and wake count.
 */
export function capChurnMargins(
	plans: readonly Plan[],
	assumptions: CostAssumptions,
	wakes: readonly number[] = WAKES_PER_DAY_SCENARIOS,
	roundUpHours: number = EXPECTED_ROUND_UP_HOURS
): CapChurnMargin[] {
	return plans.flatMap((plan) =>
		wakes.map((wakesPerDay) => {
			const costCents = cappedMonthCostCents(
				plan,
				assumptions,
				wakesPerDay,
				roundUpHours
			);
			const gross = grossMargin(plan.priceMonthlyCents, costCents);
			return {
				costCents,
				gross,
				net: netMargin(plan.priceMonthlyCents, costCents),
				planId: plan.id,
				sellable: gross >= MIN_SELLABLE_MARGIN,
				wakesPerDay,
			};
		})
	);
}

/**
 * The lowest monthly price (cap) at which a plan keeps
 * `MIN_SELLABLE_MARGIN` with this many wakes a day, rounded up to the
 * next `x.99`.
 */
export function minimumCapCents(
	plan: Pick<Plan, "hetznerServerType" | "id" | "volumeGb">,
	assumptions: CostAssumptions,
	wakesPerDay: number,
	roundUpHours: number = EXPECTED_ROUND_UP_HOURS
): number {
	const cost = cappedMonthCostCents(
		plan,
		assumptions,
		wakesPerDay,
		roundUpHours
	);
	const floor = cost / (1 - MIN_SELLABLE_MARGIN);
	return Math.ceil((floor + 1) / 100) * 100 - 1;
}
