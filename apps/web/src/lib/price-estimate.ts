/**
 * The arithmetic behind the pricing page's estimator: what one server costs
 * in a month, by how many hours a day it is online. It uses the same rates
 * as billing (`priceHourlyCents`, `priceHibernatedHourlyCents`,
 * `priceMonthlyCents`) and the usage minimum, and nothing else.
 */

export interface EstimatePlan {
	/** Price of an hour asleep on usage billing, in cents. */
	asleepHourlyCents: number;
	/** Price of an hour online on usage billing, in cents. */
	hourlyCents: number;
	/** Flat monthly price, in cents. */
	monthlyCents: number;
}

export interface UsageEstimate {
	asleepHours: number;
	onlineHours: number;
	/** What a month comes to on usage billing, in cents, minimum applied. */
	totalCents: number;
}

export const HOURS_PER_DAY = 24;

/** A month on usage billing with the server online `hoursPerDay` every day. */
export function usageEstimate(
	plan: EstimatePlan,
	hoursPerDay: number,
	hoursPerMonth: number,
	minimumCents: number
): UsageEstimate {
	const share = Math.min(1, Math.max(0, hoursPerDay / HOURS_PER_DAY));
	const onlineHours = share * hoursPerMonth;
	const asleepHours = hoursPerMonth - onlineHours;
	const metered =
		onlineHours * plan.hourlyCents + asleepHours * plan.asleepHourlyCents;
	return {
		asleepHours,
		onlineHours,
		totalCents: Math.max(minimumCents, metered),
	};
}

/**
 * Hours a day at which usage billing costs the same as the flat monthly
 * price. `null` when the two never meet between 0 and 24 hours: usage is
 * then cheaper all the way (`"usage"`) or never (`"monthly"`).
 */
export function breakEvenHoursPerDay(
	plan: EstimatePlan,
	hoursPerMonth: number,
	minimumCents: number
): { cheaper: "monthly" | "usage"; hours: null } | { hours: number } {
	const atZero = usageEstimate(plan, 0, hoursPerMonth, minimumCents).totalCents;
	const atFull = usageEstimate(
		plan,
		HOURS_PER_DAY,
		hoursPerMonth,
		minimumCents
	).totalCents;
	if (atFull <= plan.monthlyCents) {
		return { cheaper: "usage", hours: null };
	}
	if (atZero >= plan.monthlyCents) {
		return { cheaper: "monthly", hours: null };
	}
	// Past the minimum the cost is a straight line in the hours online.
	const perOnlineHour = plan.hourlyCents - plan.asleepHourlyCents;
	const onlineHours =
		(plan.monthlyCents - hoursPerMonth * plan.asleepHourlyCents) /
		perOnlineHour;
	return { hours: (onlineHours / hoursPerMonth) * HOURS_PER_DAY };
}

/** Steps the chart's top value snaps to, by size, so its half is a round sum. */
const AXIS_STEPS = [
	{ step: 1000, upTo: 2000 },
	{ step: 2000, upTo: 10_000 },
	{ step: 10_000, upTo: Number.POSITIVE_INFINITY },
] as const;

/** A round top value for the chart's price axis, at or above `cents`. */
export function axisTopCents(cents: number): number {
	const { step } =
		AXIS_STEPS.find((entry) => cents <= entry.upTo) ?? AXIS_STEPS[2];
	return Math.max(step, Math.ceil(cents / step) * step);
}
