import {
	HETZNER_FLOATING_IPV4_MONTHLY_EUR,
	HETZNER_IPV4_MONTHLY_EUR,
	HETZNER_OFFERS,
	HETZNER_PRICES_AS_OF,
	HETZNER_VOLUME_GB_MONTHLY_EUR,
} from "./hetzner-offers";
import { planInLocation, zoneLocation } from "./location-prices";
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

/**
 * Unit economics (v5 H4). Every price in `plans.ts` must be re-checkable
 * against Hetzner's live `GET /v1/pricing`:
 *
 *   HCLOUD_TOKEN=… bun scripts/check-unit-economics.ts
 *
 * parses the response with `HetznerPricingResponseSchema`, converts it
 * with `costAssumptionsFromPricing` (both in `hetzner-pricing.ts`) and
 * prints {@link marginReport}; it exits non-zero when
 * {@link marginViolations} finds a sellable plan (or the Static IP add-on)
 * whose margin is below {@link MIN_SELLABLE_MARGIN}.
 * {@link COST_ASSUMPTIONS} is the offline snapshot the unit tests use.
 *
 * Hetzner's prices differ per location, so the check runs once per price
 * zone (`PRICE_ZONES` in `locations.ts`): each zone's plans as sold there
 * ({@link zonePlans}) against the most expensive location of the
 * zone ({@link COST_ASSUMPTIONS_BY_ZONE} offline).
 *
 * Definitions (all prices and costs in USD cents, excluding VAT):
 * - gross margin = (price − cost) / price, before payment fees;
 * - net margin = (price − {@link polarFeeCents}(price) − cost) / (price −
 *   that fee), after Polar's worst-case fee on one invoice;
 * - a running hour costs the server type's hourly price, its primary IPv4
 *   and the Volume; a hibernated hour costs the Volume only (the Floating
 *   IP is the add-on); a month has {@link HOURS_PER_MONTH} hours and a VM
 *   running all month is capped at the type's monthly price.
 */

/** Hours in a billing month (365 × 24 / 12). */
export const HOURS_PER_MONTH = 730;

/**
 * Polar's merchant-of-record fee per transaction (Starter plan, read on
 * polar.sh/docs/merchant-of-record/fees on 2026-12-04): 5% + 50¢, plus
 * 1.5% for a card issued outside the US. Polar takes the percentage of
 * the total the customer pays, tax included, while our prices exclude
 * tax, so the margin gate assumes the highest sales tax Polar collects
 * for a customer: 27% (Hungary's VAT, the highest in the EU).
 */
export const POLAR_FEE = {
	basePct: 0.05,
	fixedCents: 50,
	internationalCardPct: 0.015,
	/** Highest tax rate on an invoice (EU VAT tops out at 27%). */
	maxTaxRate: 0.27,
} as const;

/**
 * Polar's fee on one invoice of `priceCents` (excluding tax) in the worst
 * case: a card issued outside the US and the highest tax rate, so
 * (5% + 1.5%) × 1.27 = 8.255% of our price, plus 50¢.
 */
export function polarFeeCents(priceCents: number): number {
	const pct = POLAR_FEE.basePct + POLAR_FEE.internationalCardPct;
	return priceCents * (1 + POLAR_FEE.maxTaxRate) * pct + POLAR_FEE.fixedCents;
}

/** Minimum gross margin of every sellable price (user decision for v5). */
export const MIN_SELLABLE_MARGIN = 0.1;

/** H4 unit-test floor: net margin of a sellable plan running all month. */
export const MIN_FULL_MONTH_NET_MARGIN = 0.05;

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
	/** Volume storage per GB-month. */
	volumeGbMonthlyCents: number;
}

/**
 * Offline snapshots of Hetzner's prices per price zone, derived from
 * `HETZNER_OFFERS` (Hetzner's API on 2026-11-28, the most expensive
 * location of each zone, net EUR × {@link EUR_TO_USD_BUFFERED}; the ECB
 * rate that day was 1.0957). They include Hetzner's 2026 price rises.
 * IPv4 and Volume prices are the same in every location. Re-check with
 * the script before creating Polar prices.
 */
function snapshotAssumptions(zone: PriceZoneId): CostAssumptions {
	const cents = (eur: number) => eur * EUR_TO_USD_BUFFERED * 100;
	const serverTypes: Record<string, ServerTypeCost> = {};
	for (const offers of Object.values(HETZNER_OFFERS)) {
		const offer = offers[zone];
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
 * Price zones with at least one sellable plan (every zone today), i.e.
 * the zones whose prices the margin gate must hold in.
 */
export function sellableZones(plans: readonly Plan[] = PLAN_LIST): PriceZone[] {
	return PRICE_ZONE_LIST.filter((zone) =>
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
		| "subscription_gross"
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
 * Every sellable price whose gross margin is below `minimum` (default
 * {@link MIN_SELLABLE_MARGIN}): each sellable plan's monthly price
 * (running all month), running and hibernated hourly rates, and both
 * Static IP add-on prices. Empty = the lineup passes.
 */
export function marginViolations(
	assumptions: CostAssumptions = COST_ASSUMPTIONS,
	minimum: number = MIN_SELLABLE_MARGIN,
	plans: readonly Plan[] = PLAN_LIST
): MarginViolation[] {
	const violations: MarginViolation[] = [];
	const check = (
		subject: MarginViolation["subject"],
		metric: MarginViolation["metric"],
		margin: number
	) => {
		if (!(margin >= minimum)) {
			violations.push({ margin, metric, minimum, subject });
		}
	};
	for (const plan of plans) {
		if (!plan.sellable) {
			continue;
		}
		const margin = planMargin(plan, assumptions);
		check(plan.id, "subscription_gross", margin.subscription.gross);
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
 */
export function marginReport(
	assumptions: CostAssumptions = COST_ASSUMPTIONS,
	plans: readonly Plan[] = PLAN_LIST,
	zoneName?: string
): string {
	const lines = [
		`Unit economics${zoneName ? `, ${zoneName}` : ""} (${assumptions.source} prices, ${assumptions.asOf}; minimum gross margin ${percent(MIN_SELLABLE_MARGIN)})`,
		"plan      sellable  price/mo  cost/mo   gross    net      run/h gross  hib/h gross  net@50%",
	];
	for (const plan of plans) {
		const full = planMargin(plan, assumptions);
		const half = planMargin(plan, assumptions, { dutyCycle: 0.5 });
		lines.push(
			[
				plan.id.padEnd(9),
				(plan.sellable ? "yes" : "no").padEnd(9),
				dollars(plan.priceMonthlyCents).padEnd(9),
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
	plans: readonly Plan[] = PLAN_LIST
): ZoneEconomics {
	const scaled = zonePlans(zone, plans);
	return {
		assumptions,
		plans: scaled,
		violations: marginViolations(assumptions, minimum, scaled).map(
			(violation) => ({ ...violation, zone: zone.id })
		),
		zone,
	};
}

/**
 * The offline gate over every zone with a sellable plan, against
 * {@link COST_ASSUMPTIONS_BY_ZONE} (one snapshot per zone, built from the
 * Hetzner offer table, so a zone cannot be sold unchecked).
 */
export function snapshotZoneEconomics(
	minimum: number = MIN_SELLABLE_MARGIN,
	plans: readonly Plan[] = PLAN_LIST
): ZoneEconomics[] {
	return sellableZones(plans).map((zone) =>
		zoneEconomics(zone, COST_ASSUMPTIONS_BY_ZONE[zone.id], minimum, plans)
	);
}
