import {
	COST_ASSUMPTIONS,
	type CostAssumptions,
	MIN_MONTHLY_CAP_MARGIN,
	MIN_SELLABLE_MARGIN,
	planMargin,
	spotCostCents,
	staticIpMargin,
} from "./economics";
import {
	isFlatPricePlan,
	PLAN_LIST,
	type Plan,
	STATIC_IP_ADDON,
} from "./plans";

function percent(value: number): string {
	return Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : "n/a";
}

function dollars(cents: number): string {
	return `$${(cents / 100).toFixed(2)}`;
}

/**
 * Human-readable table (one line per plan plus the add-on) for the
 * unit-economics script: cost vs price and margins at 100% and 50% duty.
 * `cap` is the monthly cap's worst-case profit against `spot/mo`,
 * the month's cost at the spot rate; the other columns use `cost/mo`, at
 * the buffered rate.
 */
export function marginReport(
	assumptions: CostAssumptions = COST_ASSUMPTIONS,
	plans: readonly Plan[] = PLAN_LIST,
	zoneName?: string,
	floors: { cap: number; gross: number } = {
		cap: MIN_MONTHLY_CAP_MARGIN,
		gross: MIN_SELLABLE_MARGIN,
	}
): string {
	const lines = [
		`Unit economics${zoneName ? `, ${zoneName}` : ""} (${assumptions.source} prices, ${assumptions.asOf}; minimum cap margin ${percent(floors.cap)}, minimum gross margin ${percent(floors.gross)})`,
		"plan      sellable  price/mo  spot/mo   cap      cost/mo   gross    net      run/h gross  hib/h gross  net@50%",
	];
	for (const plan of plans.filter(({ id }) => !isFlatPricePlan(id))) {
		const full = planMargin(plan, assumptions);
		const half = planMargin(plan, assumptions, { dutyCycle: 0.5 });
		lines.push(
			[
				plan.id.padEnd(9),
				(plan.sellable ? "yes" : "no").padEnd(9),
				dollars(plan.priceMonthlyCents).padEnd(9),
				dollars(spotCostCents(full.costs.monthlyCents, assumptions)).padEnd(9),
				percent(full.cap).padEnd(8),
				dollars(full.costs.monthlyCents).padEnd(9),
				percent(full.subscription.gross).padEnd(8),
				percent(full.subscription.net).padEnd(8),
				percent(full.runningHourlyGross).padEnd(12),
				percent(full.hibernatedHourlyGross).padEnd(12),
				percent(half.subscription.net),
			].join(" ")
		);
	}
	const ip = staticIpMargin(assumptions);
	lines.push(
		[
			STATIC_IP_ADDON.id.padEnd(9),
			"yes".padEnd(9),
			dollars(STATIC_IP_ADDON.priceMonthlyCents).padEnd(9),
			"".padEnd(9),
			"".padEnd(8),
			dollars(assumptions.floatingIpv4MonthlyCents).padEnd(9),
			percent(ip.monthly.gross).padEnd(8),
			percent(ip.monthly.net).padEnd(8),
			percent(ip.hourlyGross),
		].join(" ")
	);
	return lines.join("\n");
}
