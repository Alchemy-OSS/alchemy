import { z } from "zod";

import {
	COST_ASSUMPTIONS_BY_ZONE,
	type CostAssumptions,
	type ServerTypeCost,
} from "./cost-snapshots";
import {
	EU_LOCATIONS,
	type LocationId,
	PLAN_LIST,
	type Plan,
	type PlanId,
	PRICE_ZONE_LIST,
	type PriceZone,
	type PriceZoneId,
	planInLocation,
	STATIC_IP_ADDON,
	serverTypeIn,
	USAGE_MINIMUM_MONTHLY_CENTS,
} from "./plans";

/**
 * Unit economics (v5 H4). Every price in `plans.ts` must be re-checkable
 * against Hetzner's live `GET /v1/pricing`:
 *
 *   HCLOUD_TOKEN=… bun scripts/check-unit-economics.ts
 *
 * parses the response with {@link HetznerPricingResponseSchema}, converts
 * it with {@link costAssumptionsFromPricing} and prints
 * {@link marginReport}; it exits non-zero when {@link marginViolations}
 * finds a sellable plan (or the Static IP add-on) whose margin is below
 * {@link MIN_SELLABLE_MARGIN}. {@link COST_ASSUMPTIONS} is the offline
 * snapshot the unit tests use.
 *
 * Hetzner's prices differ per location, so the check runs once per price
 * zone (`PRICE_ZONES` in `plans.ts`): each zone's plans at that zone's
 * prices ({@link zonePlans}) against the most expensive location of the
 * zone ({@link COST_ASSUMPTIONS_BY_ZONE} offline).
 *
 * Definitions (all prices and costs in USD cents, excluding VAT):
 * - gross margin = (price − cost) / price, before payment fees;
 * - net margin = (price × (1 − POLAR_FEE.pct) − POLAR_FEE.fixedCents − cost)
 *   / that same net price, after Polar's fee on a monthly invoice;
 * - a running hour costs the server type's hourly price, its primary IPv4
 *   and the Volume; a hibernated hour costs the Volume only (the Floating
 *   IP is the add-on); a month has {@link HOURS_PER_MONTH} hours and a VM
 *   running all month is capped at the type's monthly price.
 */

/** Hours in a billing month (365 × 24 / 12). */
export const HOURS_PER_MONTH = 730;

/** Polar's fee per invoice (v5 backlog: 7% + 50¢). */
export const POLAR_FEE = { fixedCents: 50, pct: 0.07 } as const;

/** Minimum gross margin of every sellable price (user decision for v5). */
export const MIN_SELLABLE_MARGIN = 0.1;

/** H4 unit-test floor: net margin of a sellable plan running all month. */
export const MIN_FULL_MONTH_NET_MARGIN = 0.05;

/** H4 unit-test floor: every usage rate is at least this multiple of its cost. */
export const MIN_USAGE_RATE_MARKUP = 1.15;

/** EUR → USD rate used for live prices, with a safety buffer (H4). */
export const EUR_TO_USD_BUFFERED = 1.19;

const EU_COST_SNAPSHOT = COST_ASSUMPTIONS_BY_ZONE.eu;
if (!EU_COST_SNAPSHOT) {
	throw new Error("COST_ASSUMPTIONS_BY_ZONE has no Europe snapshot");
}

/** The Europe (base price zone) snapshot; the default of every check. */
export const COST_ASSUMPTIONS: CostAssumptions = EU_COST_SNAPSHOT;

/**
 * The plans a price zone can sell or run, as sold there: every plan
 * whose server type exists in one of the zone's locations, at the zone's
 * prices and on the zone's server type (`planInLocation`; the US runs the
 * first CPX generation).
 */
export function zonePlans(
	zone: PriceZone,
	plans: readonly Plan[] = PLAN_LIST
): Plan[] {
	return plans.flatMap((plan) => {
		const location = zone.locations.find((candidate) =>
			plan.locations.includes(candidate)
		);
		return location ? [planInLocation(plan, location)] : [];
	});
}

/**
 * Price zones with at least one sellable plan (every zone since all six
 * regions sell), i.e. the zones whose prices the margin gate must hold in.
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

/** Margin after Polar's fee on one invoice of `priceCents`. */
export function netMargin(priceCents: number, costCents: number): number {
	const net = priceCents * (1 - POLAR_FEE.pct) - POLAR_FEE.fixedCents;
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
		if (!(plan.sellable || assumptions.serverTypes[plan.hetznerServerType])) {
			lines.push(
				`${plan.id.padEnd(9)} ${"no".padEnd(9)} ${dollars(plan.priceMonthlyCents).padEnd(9)} no cost data for ${plan.hetznerServerType}`
			);
			continue;
		}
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
 * {@link COST_ASSUMPTIONS_BY_ZONE}. Throws when such a zone has no
 * snapshot, so a new zone cannot be sold unchecked.
 */
export function snapshotZoneEconomics(
	minimum: number = MIN_SELLABLE_MARGIN,
	plans: readonly Plan[] = PLAN_LIST
): ZoneEconomics[] {
	return sellableZones(plans).map((zone) => {
		const assumptions = COST_ASSUMPTIONS_BY_ZONE[zone.id];
		if (!assumptions) {
			throw new Error(`No cost snapshot for price zone "${zone.id}"`);
		}
		return zoneEconomics(zone, assumptions, minimum, plans);
	});
}

// ---------------------------------------------------------------------------
// Hetzner GET /v1/pricing
// ---------------------------------------------------------------------------

/** Hetzner returns prices as decimal strings, e.g. "0.0059663865546218". */
const HetznerPriceSchema = z.looseObject({
	gross: z.string(),
	net: z.string(),
});

const HetznerLocationPriceSchema = z.looseObject({
	location: z.string(),
	price_hourly: HetznerPriceSchema.optional(),
	price_monthly: HetznerPriceSchema,
});

/** The subset of `GET /v1/pricing` the cost model reads (unknown fields pass). */
export const HetznerPricingResponseSchema = z.looseObject({
	pricing: z.looseObject({
		currency: z.string(),
		floating_ips: z
			.array(
				z.looseObject({
					prices: z.array(HetznerLocationPriceSchema),
					type: z.string(),
				})
			)
			.default([]),
		primary_ips: z
			.array(
				z.looseObject({
					prices: z.array(HetznerLocationPriceSchema),
					type: z.string(),
				})
			)
			.default([]),
		server_types: z.array(
			z.looseObject({
				name: z.string(),
				prices: z.array(HetznerLocationPriceSchema),
			})
		),
		volume: z.looseObject({ price_per_gb_month: HetznerPriceSchema }),
	}),
});
export type HetznerPricingResponse = z.infer<
	typeof HetznerPricingResponseSchema
>;

function toUsdCents(value: string, rate: number): number {
	const amount = Number(value);
	if (!Number.isFinite(amount) || amount < 0) {
		throw new Error(`Invalid Hetzner price "${value}"`);
	}
	return amount * rate * 100;
}

function maxPrice(
	prices: readonly z.infer<typeof HetznerLocationPriceSchema>[],
	locations: readonly string[],
	pick: (price: z.infer<typeof HetznerLocationPriceSchema>) => string | null,
	rate: number
): number | null {
	let best: number | null = null;
	for (const price of prices) {
		if (!locations.includes(price.location)) {
			continue;
		}
		const raw = pick(price);
		if (raw === null) {
			continue;
		}
		const cents = toUsdCents(raw, rate);
		best = best === null ? cents : Math.max(best, cents);
	}
	return best;
}

/** The most expensive price of one server type over `at`, or null when it has none there. */
function typeCostIn(
	pricing: HetznerPricingResponse["pricing"],
	name: string,
	at: readonly string[],
	rate: number
): ServerTypeCost | null {
	const type = pricing.server_types.find(
		(candidate) => candidate.name === name
	);
	if (!type) {
		return null;
	}
	const hourly = maxPrice(
		type.prices,
		at,
		(price) => price.price_hourly?.net ?? null,
		rate
	);
	const monthly = maxPrice(
		type.prices,
		at,
		(price) => price.price_monthly.net,
		rate
	);
	return hourly === null || monthly === null
		? null
		: { hourlyCents: hourly, monthlyCents: monthly };
}

/**
 * Convert a live pricing response into {@link CostAssumptions}: net
 * (excl. VAT) prices, the most expensive of `locations` (default: the EU
 * locations), each plan on its type there (`serverTypeIn`), converted
 * with `eurToUsd` when the currency is EUR ({@link EUR_TO_USD_BUFFERED} by
 * default; USD prices are taken as is). Throws when the type of a
 * sellable plan has no price there; a retired plan without one is left
 * out (it is never sold). For one price zone, pass the zone's `locations`
 * and `skipPlansElsewhere`.
 */
export function costAssumptionsFromPricing(
	response: HetznerPricingResponse,
	options: {
		asOf: string;
		eurToUsd?: number;
		locations?: readonly LocationId[];
		plans?: readonly Plan[];
		/**
		 * Skip plans whose server type is not sold in any of `locations`
		 * (a price-zone check); by default such a plan is costed on its own
		 * locations.
		 */
		skipPlansElsewhere?: boolean;
	}
): CostAssumptions {
	const { pricing } = response;
	const currency = pricing.currency.toUpperCase();
	const rate =
		currency === "USD" ? 1 : (options.eurToUsd ?? EUR_TO_USD_BUFFERED);
	const locations: readonly string[] = options.locations ?? EU_LOCATIONS;
	const serverTypes: Record<string, ServerTypeCost> = {};
	for (const plan of options.plans ?? PLAN_LIST) {
		const planLocations = plan.locations.filter((location) =>
			locations.includes(location)
		);
		if (planLocations.length === 0 && options.skipPlansElsewhere) {
			continue;
		}
		const where = planLocations.length > 0 ? planLocations : plan.locations;
		// The type differs per location in the US (`serverTypeIn`).
		for (const name of new Set(where.map((at) => serverTypeIn(plan, at)))) {
			const at = where.filter(
				(location) => serverTypeIn(plan, location) === name
			);
			const cost = typeCostIn(pricing, name, at, rate);
			if (cost) {
				serverTypes[name] = cost;
			} else if (plan.sellable) {
				throw new Error(
					`Hetzner pricing has no ${name} price in ${at.join(", ")}`
				);
			}
		}
	}
	const ipv4 = (list: typeof pricing.floating_ips) =>
		maxPrice(
			list.find((entry) => entry.type === "ipv4")?.prices ?? [],
			locations,
			(price) => price.price_monthly.net,
			rate
		);
	const floating = ipv4(pricing.floating_ips);
	const primary = ipv4(pricing.primary_ips);
	if (floating === null || primary === null) {
		throw new Error("Hetzner pricing has no IPv4 price for the locations");
	}
	return {
		asOf: options.asOf,
		floatingIpv4MonthlyCents: floating,
		primaryIpv4MonthlyCents: primary,
		serverTypes,
		source: "live",
		volumeGbMonthlyCents: toUsdCents(
			pricing.volume.price_per_gb_month.net,
			rate
		),
	};
}
