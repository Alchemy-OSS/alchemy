import {
	HETZNER_FLOATING_IPV4_MONTHLY_EUR,
	HETZNER_IPV4_MONTHLY_EUR,
	HETZNER_OFFERS,
	HETZNER_PRICES_AS_OF,
	HETZNER_VOLUME_GB_MONTHLY_EUR,
	planOfferIn,
} from "./hetzner-offers";
import { planInLocation, zoneLocation } from "./location-prices";
import {
	BASE_PRICE_ZONE,
	LAUNCH_LOCATIONS,
	type LocationId,
	zoneLocationIds,
} from "./locations";
import { isLocationOpen } from "./open-locations";
import {
	PLAN_LIST,
	type Plan,
	type PlanId,
	PRICE_ZONE_LIST,
	type PriceZone,
	type PriceZoneId,
	STATIC_IP_ADDON,
	USAGE_MINIMUM_MONTHLY_CENTS,
} from "./plans";
import { capMargin, polarFeeCents } from "./sale-fees";

export {
	capMargin,
	capPriceFor,
	POLAR_FEE,
	polarFeeCents,
	saleFeeCents,
	WORST_CASE_SALE_FEES,
	worstCaseFeePct,
} from "./sale-fees";

/**
 * Unit economics (v5 H4). Every price in `plans.ts` must be re-checkable
 * against Hetzner's live `GET /v1/pricing`:
 *
 *   HCLOUD_TOKEN=… bun scripts/check-unit-economics.ts
 *
 * parses the response with `HetznerPricingResponseSchema`, converts
 * it with `costAssumptionsFromPricing` (`hetzner-pricing.ts`) and prints
 * {@link marginReport}; it exits non-zero when {@link marginViolations}
 * finds a sellable price below its floor: a monthly cap below
 * {@link MIN_MONTHLY_CAP_MARGIN} (profit after Polar's fee, pricing v3), or
 * an hourly rate or the Static IP add-on below {@link MIN_SELLABLE_MARGIN}
 * gross. {@link COST_ASSUMPTIONS} is the offline snapshot the unit tests use.
 *
 * Hetzner's prices differ per location, so the check runs once per price
 * zone (`PRICE_ZONES` in `locations.ts`) that has an open location: each
 * zone's plans at that zone's prices ({@link zonePlans}) against the most
 * expensive location new servers of the zone are placed in
 * ({@link zoneCostLocations}; Helsinki for Europe since pricing v3;
 * {@link COST_ASSUMPTIONS_BY_ZONE} offline).
 *
 * Definitions (all prices and costs in USD cents, excluding VAT):
 * - gross margin = (price − cost) / price, before payment fees;
 * - net margin = (price − {@link polarFeeCents}(price) − cost) / (price −
 *   that fee), after Polar's worst-case fee on a monthly invoice;
 * - cap margin = (price − every fee of a sale in the worst case − cost at
 *   the spot EUR→USD rate × the card FX markup) / price: the profit share
 *   of a monthly cap ({@link capMargin}, {@link WORST_CASE_SALE_FEES});
 * - a running hour costs the server type's hourly price, its primary IPv4
 *   and the Volume; a hibernated hour costs the Volume only (the Floating
 *   IP is the add-on); a month has {@link HOURS_PER_MONTH} hours and a VM
 *   running all month is capped at the type's monthly price.
 */

/** Hours in a billing month (365 × 24 / 12). */
export const HOURS_PER_MONTH = 730;

/**
 * Minimum gross margin of every sellable hourly rate and add-on price
 * (user decision for v5). Monthly caps have their own floor since
 * pricing v3 ({@link MIN_MONTHLY_CAP_MARGIN}).
 */
export const MIN_SELLABLE_MARGIN = 0.1;

/**
 * Pricing v3 (Jia Wei, 10 Dec 2026: start with a thin margin, raise prices
 * later, never lose money on a sale, Polar and other fees included): the
 * lowest {@link capMargin} of a sellable plan's monthly cap, i.e. its
 * profit after every fee of a sale in the worst case
 * ({@link WORST_CASE_SALE_FEES}), in the location new servers are placed in.
 */
export const MIN_MONTHLY_CAP_MARGIN = 0.02;

/**
 * Margin points above its floor a price the price watch paused needs to
 * resume (no flapping), and the least an automatic reprice restores: 2
 * points over the 10% gross floor, 1 point over the thin 2% cap floor.
 */
export const GROSS_RESUME_MARGIN_BAND = 0.02;
export const CAP_RESUME_MARGIN_BAND = 0.01;

/**
 * The EUR→USD rate (2026-11-28) the offline snapshots' spot costs use for
 * the monthly cap check. The ECB rate on 2026-12-09 was 1.0880, so the
 * snapshot is on the safe side; live checks use the ECB rate of the day.
 */
export const EUR_TO_USD_SNAPSHOT = 1.0957;

/** H4 unit-test floor: every usage rate is at least this multiple of its cost. */
export const MIN_USAGE_RATE_MARKUP = 1.15;

/** EUR → USD rate used for live prices, with a safety buffer (H4). */
export const EUR_TO_USD_BUFFERED = 1.19;

export interface ServerTypeCost {
	hourlyCents: number;
	monthlyCents: number;
}

export interface CostAssumptions {
	/** ISO date the prices were read. */
	asOf: string;
	/** Floating IPv4, per month (the Static IP add-on's cost). */
	floatingIpv4MonthlyCents: number;
	/** Primary IPv4 of a VM, per month (billed hourly while the VM exists). */
	primaryIpv4MonthlyCents: number;
	/** Per Hetzner server type name (`cx23`, …). */
	serverTypes: Record<string, ServerTypeCost>;
	source: "snapshot" | "live";
	/**
	 * Factor from these costs to the same costs at the spot EUR→USD rate
	 * (the ECB rate, no safety buffer); absent = 1 (already spot, or USD).
	 * Monthly caps are checked at spot, after Polar's fee
	 * ({@link capMargin}); everything else at the buffered rate.
	 */
	spotFactor?: number;
	/** Volume storage per GB-month. */
	volumeGbMonthlyCents: number;
}

/** Spot factor of the snapshots ({@link CostAssumptions.spotFactor}). */
const SNAPSHOT_SPOT_FACTOR = EUR_TO_USD_SNAPSHOT / EUR_TO_USD_BUFFERED;

/**
 * Offline snapshots of Hetzner's prices per price zone, derived from
 * `HETZNER_OFFERS` and `HETZNER_LOCATION_PRICES` (Hetzner's API on
 * `HETZNER_PRICES_AS_OF`, net EUR × {@link EUR_TO_USD_BUFFERED}), at the
 * most expensive location new servers of the zone can be placed in:
 * Helsinki (`LAUNCH_LOCATIONS`) for Europe since pricing v3, every
 * location of the other zones. They include Hetzner's 2026 price rises.
 * IPv4 and Volume prices are the same in every location. Re-check with
 * the script before creating Polar prices.
 */
function snapshotAssumptions(zone: PriceZoneId): CostAssumptions {
	const cents = (eur: number) => eur * EUR_TO_USD_BUFFERED * 100;
	const locations: readonly LocationId[] =
		zone === BASE_PRICE_ZONE ? LAUNCH_LOCATIONS : zoneLocationIds([zone]);
	const serverTypes: Record<string, ServerTypeCost> = {};
	for (const id of Object.keys(HETZNER_OFFERS) as PlanId[]) {
		const offer = locations
			.map((location) => planOfferIn({ id }, location))
			.reduce((a, b) => (b.monthlyEur > a.monthlyEur ? b : a));
		serverTypes[offer.serverType] = {
			hourlyCents: cents(offer.hourlyEur),
			monthlyCents: cents(offer.monthlyEur),
		};
	}
	return {
		asOf: HETZNER_PRICES_AS_OF,
		floatingIpv4MonthlyCents: cents(HETZNER_FLOATING_IPV4_MONTHLY_EUR),
		primaryIpv4MonthlyCents: cents(HETZNER_IPV4_MONTHLY_EUR),
		serverTypes,
		source: "snapshot",
		spotFactor: SNAPSHOT_SPOT_FACTOR,
		volumeGbMonthlyCents: cents(HETZNER_VOLUME_GB_MONTHLY_EUR),
	};
}

export const COST_ASSUMPTIONS_BY_ZONE: Record<PriceZoneId, CostAssumptions> = {
	eu: snapshotAssumptions("eu"),
	sin: snapshotAssumptions("sin"),
	us: snapshotAssumptions("us"),
};

/** The Europe (base price zone) snapshot; the default of every check. */
export const COST_ASSUMPTIONS: CostAssumptions = COST_ASSUMPTIONS_BY_ZONE.eu;

/**
 * The plans a price zone can sell or run, as sold there: every plan whose
 * server type exists in one of the zone's locations, with the zone's
 * prices, server type and specs (`planInLocation`).
 */
export function zonePlans(
	zone: PriceZone,
	plans: readonly Plan[] = PLAN_LIST
): Plan[] {
	return plans
		.filter((plan) =>
			zone.locations.some((location) => plan.locations.includes(location))
		)
		.map((plan) => planInLocation(plan, zoneLocation(zone)));
}

/**
 * The locations a zone's prices are costed on: the zone's open locations
 * (where new servers are placed; Helsinki for Europe since pricing v3),
 * or all of its locations while none is open.
 */
export function zoneCostLocations(zone: PriceZone): LocationId[] {
	const open = zone.locations.filter(isLocationOpen);
	return open.length > 0 ? open : [...zone.locations];
}

/**
 * Price zones that sell: an open location and at least one sellable plan
 * (Europe today), i.e. the zones whose prices the margin gate must hold
 * in. A closed zone (Singapore, the US) sells nothing, so it is not gated
 * until it opens.
 */
export function sellableZones(plans: readonly Plan[] = PLAN_LIST): PriceZone[] {
	return PRICE_ZONE_LIST.filter(
		(zone) =>
			zone.locations.some(isLocationOpen) &&
			zonePlans(zone, plans).some((plan) => plan.sellable)
	);
}

export interface PlanCosts {
	/** A hibernated hour: the Volume only. */
	hibernatedHourlyCents: number;
	/** A month at the duty cycle (server and primary IP while running, Volume always). */
	monthlyCents: number;
	/** A running hour: server type + primary IPv4 + Volume. */
	runningHourlyCents: number;
}

export interface MarginPair {
	gross: number;
	net: number;
}

export interface PlanMargin {
	/**
	 * The monthly cap's profit share after Polar's fee, against the month's
	 * cost at the spot rate ({@link capMargin}; pricing v3 gate).
	 */
	cap: number;
	costs: PlanCosts;
	/** Fraction of the month the server runs (1 = always on). */
	dutyCycle: number;
	hibernatedHourlyGross: number;
	planId: PlanId;
	runningHourlyGross: number;
	sellable: boolean;
	/** Monthly subscription price against the month's cost. */
	subscription: MarginPair;
	/** Usage billing for the month (with the usage minimum) against its cost. */
	usage: MarginPair;
}

/** (price − cost) / price; −Infinity for a non-positive price. */
export function grossMargin(priceCents: number, costCents: number): number {
	return priceCents > 0
		? (priceCents - costCents) / priceCents
		: Number.NEGATIVE_INFINITY;
}

/** Margin after Polar's worst-case fee ({@link polarFeeCents}) on one invoice of `priceCents`. */
export function netMargin(priceCents: number, costCents: number): number {
	const net = priceCents - polarFeeCents(priceCents);
	return net > 0 ? (net - costCents) / net : Number.NEGATIVE_INFINITY;
}

/** A cost of `assumptions` at the spot rate ({@link CostAssumptions.spotFactor}). */
export function spotCostCents(
	costCents: number,
	assumptions: Pick<CostAssumptions, "spotFactor">
): number {
	return costCents * (assumptions.spotFactor ?? 1);
}

function serverTypeCost(
	plan: Plan,
	assumptions: CostAssumptions
): ServerTypeCost {
	const cost = assumptions.serverTypes[plan.hetznerServerType];
	if (!cost) {
		throw new Error(
			`No cost for server type ${plan.hetznerServerType} (plan ${plan.id})`
		);
	}
	return cost;
}

/** Hetzner costs of a plan at a duty cycle (0–1). */
export function planCosts(
	plan: Plan,
	assumptions: CostAssumptions,
	dutyCycle = 1
): PlanCosts {
	const duty = Math.min(1, Math.max(0, dutyCycle));
	const server = serverTypeCost(plan, assumptions);
	const volumeMonthly = plan.volumeGb * assumptions.volumeGbMonthlyCents;
	const volumeHourly = volumeMonthly / HOURS_PER_MONTH;
	const ipHourly = assumptions.primaryIpv4MonthlyCents / HOURS_PER_MONTH;
	const serverMonth = Math.min(
		server.hourlyCents * HOURS_PER_MONTH * duty,
		server.monthlyCents
	);
	return {
		hibernatedHourlyCents: volumeHourly,
		monthlyCents:
			serverMonth + assumptions.primaryIpv4MonthlyCents * duty + volumeMonthly,
		runningHourlyCents: server.hourlyCents + ipHourly + volumeHourly,
	};
}

/** Margins of a plan's prices (H4 `planMargin(plan, assumptions, { dutyCycle })`). */
export function planMargin(
	plan: Plan,
	assumptions: CostAssumptions = COST_ASSUMPTIONS,
	options: { dutyCycle?: number } = {}
): PlanMargin {
	const dutyCycle = Math.min(1, Math.max(0, options.dutyCycle ?? 1));
	const costs = planCosts(plan, assumptions, dutyCycle);
	const usageRevenue = Math.max(
		USAGE_MINIMUM_MONTHLY_CENTS,
		plan.priceHourlyCents * HOURS_PER_MONTH * dutyCycle +
			plan.priceHibernatedHourlyCents * HOURS_PER_MONTH * (1 - dutyCycle)
	);
	return {
		cap: capMargin(
			plan.priceMonthlyCents,
			spotCostCents(costs.monthlyCents, assumptions)
		),
		costs,
		dutyCycle,
		hibernatedHourlyGross: grossMargin(
			plan.priceHibernatedHourlyCents,
			costs.hibernatedHourlyCents
		),
		planId: plan.id,
		runningHourlyGross: grossMargin(
			plan.priceHourlyCents,
			costs.runningHourlyCents
		),
		sellable: plan.sellable,
		subscription: {
			gross: grossMargin(plan.priceMonthlyCents, costs.monthlyCents),
			net: netMargin(plan.priceMonthlyCents, costs.monthlyCents),
		},
		usage: {
			gross: grossMargin(usageRevenue, costs.monthlyCents),
			net: netMargin(usageRevenue, costs.monthlyCents),
		},
	};
}

export interface StaticIpMargin {
	hourlyGross: number;
	monthly: MarginPair;
}

/** Margins of the Static IP add-on (B2) against the Floating IPv4 price. */
export function staticIpMargin(
	assumptions: CostAssumptions = COST_ASSUMPTIONS
): StaticIpMargin {
	const monthlyCost = assumptions.floatingIpv4MonthlyCents;
	return {
		hourlyGross: grossMargin(
			STATIC_IP_ADDON.priceHourlyCents,
			monthlyCost / HOURS_PER_MONTH
		),
		monthly: {
			gross: grossMargin(STATIC_IP_ADDON.priceMonthlyCents, monthlyCost),
			net: netMargin(STATIC_IP_ADDON.priceMonthlyCents, monthlyCost),
		},
	};
}

export interface MarginViolation {
	margin: number;
	metric:
		| "monthly_cap"
		| "running_hourly_gross"
		| "hibernated_hourly_gross"
		| "static_ip_monthly_gross"
		| "static_ip_hourly_gross";
	minimum: number;
	/** A plan id, or `STATIC_IP_ADDON.id`. */
	subject: PlanId | typeof STATIC_IP_ADDON.id;
	/** The price zone the price was checked in (absent = Europe base). */
	zone?: PriceZoneId;
}

/**
 * Every sellable price below its floor: each sellable plan's monthly cap
 * (running all month) below `capMinimum` cap margin (default
 * {@link MIN_MONTHLY_CAP_MARGIN}), its running and hibernated hourly rates
 * and both Static IP add-on prices below `minimum` gross margin (default
 * {@link MIN_SELLABLE_MARGIN}). Empty = the lineup passes.
 */
export function marginViolations(
	assumptions: CostAssumptions = COST_ASSUMPTIONS,
	minimum: number = MIN_SELLABLE_MARGIN,
	plans: readonly Plan[] = PLAN_LIST,
	capMinimum: number = MIN_MONTHLY_CAP_MARGIN
): MarginViolation[] {
	const violations: MarginViolation[] = [];
	const check = (
		subject: MarginViolation["subject"],
		metric: MarginViolation["metric"],
		margin: number,
		floor = minimum
	) => {
		if (!(margin >= floor)) {
			violations.push({ margin, metric, minimum: floor, subject });
		}
	};
	for (const plan of plans) {
		if (!plan.sellable) {
			continue;
		}
		const margin = planMargin(plan, assumptions);
		check(plan.id, "monthly_cap", margin.cap, capMinimum);
		check(plan.id, "running_hourly_gross", margin.runningHourlyGross);
		check(plan.id, "hibernated_hourly_gross", margin.hibernatedHourlyGross);
	}
	const ip = staticIpMargin(assumptions);
	check(STATIC_IP_ADDON.id, "static_ip_monthly_gross", ip.monthly.gross);
	check(STATIC_IP_ADDON.id, "static_ip_hourly_gross", ip.hourlyGross);
	return violations;
}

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
	for (const plan of plans) {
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

export interface ZoneEconomics {
	assumptions: CostAssumptions;
	/** The zone's plans at the zone's prices. */
	plans: Plan[];
	violations: MarginViolation[];
	zone: PriceZone;
}

/**
 * The margin gate for one price zone: the zone's plans at the zone's
 * prices against `assumptions` (that zone's costs). Violations carry the
 * zone id.
 */
export function zoneEconomics(
	zone: PriceZone,
	assumptions: CostAssumptions,
	minimum: number = MIN_SELLABLE_MARGIN,
	plans: readonly Plan[] = PLAN_LIST,
	capMinimum: number = MIN_MONTHLY_CAP_MARGIN
): ZoneEconomics {
	const scaled = zonePlans(zone, plans);
	return {
		assumptions,
		plans: scaled,
		violations: marginViolations(
			assumptions,
			minimum,
			scaled,
			capMinimum
		).map(
			(violation) => ({ ...violation, zone: zone.id })
		),
		zone,
	};
}

/**
 * The offline gate over every zone that sells ({@link sellableZones}),
 * against {@link COST_ASSUMPTIONS_BY_ZONE}. Throws when such a zone has no
 * snapshot, so a new zone cannot be sold unchecked.
 */
export function snapshotZoneEconomics(
	minimum: number = MIN_SELLABLE_MARGIN,
	plans: readonly Plan[] = PLAN_LIST,
	capMinimum: number = MIN_MONTHLY_CAP_MARGIN
): ZoneEconomics[] {
	return sellableZones(plans).map((zone) =>
		zoneEconomics(
			zone,
			COST_ASSUMPTIONS_BY_ZONE[zone.id],
			minimum,
			plans,
			capMinimum
		)
	);
}
