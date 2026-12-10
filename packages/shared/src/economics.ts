import {
<<<<<<< origin/port/regions-1210
	HETZNER_FLOATING_IPV4_MONTHLY_EUR,
	HETZNER_IPV4_MONTHLY_EUR,
	HETZNER_OFFERS,
	HETZNER_PRICES_AS_OF,
	HETZNER_VOLUME_GB_MONTHLY_EUR,
} from "./hetzner-offers";
import { planInLocation, zoneLocation } from "./location-prices";
import {
||||||| a627ddc0
	EU_LOCATIONS,
	type LocationId,
=======
	isLocationOpen,
	LAUNCH_LOCATIONS,
	type LocationId,
>>>>>>> origin/merge/alchemy-1210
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
<<<<<<< origin/port/regions-1210
 * parses the response with `HetznerPricingResponseSchema`, converts it
 * with `costAssumptionsFromPricing` (both in `hetzner-pricing.ts`) and
 * prints {@link marginReport}; it exits non-zero when
 * {@link marginViolations} finds a sellable plan (or the Static IP add-on)
 * whose margin is below {@link MIN_SELLABLE_MARGIN}.
 * {@link COST_ASSUMPTIONS} is the offline snapshot the unit tests use.
||||||| a627ddc0
 * parses the response with {@link HetznerPricingResponseSchema}, converts
 * it with {@link costAssumptionsFromPricing} and prints
 * {@link marginReport}; it exits non-zero when {@link marginViolations}
 * finds a sellable plan (or the Static IP add-on) whose margin is below
 * {@link MIN_SELLABLE_MARGIN}. {@link COST_ASSUMPTIONS} is the offline
 * snapshot the unit tests use.
=======
 * parses the response with {@link HetznerPricingResponseSchema}, converts
 * it with {@link costAssumptionsFromPricing} and prints
 * {@link marginReport}; it exits non-zero when {@link marginViolations}
 * finds a sellable price below its floor: a monthly cap below
 * {@link MIN_MONTHLY_CAP_MARGIN} (profit after Polar's fee, pricing v3), or
 * an hourly rate or the Static IP add-on below {@link MIN_SELLABLE_MARGIN}
 * gross. {@link COST_ASSUMPTIONS} is the offline snapshot the unit tests use.
>>>>>>> origin/merge/alchemy-1210
 *
 * Hetzner's prices differ per location, so the check runs once per price
<<<<<<< origin/port/regions-1210
 * zone (`PRICE_ZONES` in `locations.ts`): each zone's plans as sold there
 * ({@link zonePlans}) against the most expensive location of the
 * zone ({@link COST_ASSUMPTIONS_BY_ZONE} offline).
||||||| a627ddc0
 * zone (`PRICE_ZONES` in `plans.ts`): each zone's plans at that zone's
 * prices ({@link zonePlans}) against the most expensive location of the
 * zone ({@link COST_ASSUMPTIONS_BY_ZONE} offline).
=======
 * zone (`PRICE_ZONES` in `plans.ts`) that has an open location: each
 * zone's plans at that zone's prices ({@link zonePlans}) against the most
 * expensive location new servers of the zone are placed in
 * ({@link zoneCostLocations}; Helsinki for Europe since pricing v3;
 * {@link COST_ASSUMPTIONS_BY_ZONE} offline).
>>>>>>> origin/merge/alchemy-1210
 *
 * Definitions (all prices and costs in USD cents, excluding VAT):
 * - gross margin = (price − cost) / price, before payment fees;
<<<<<<< origin/port/regions-1210
 * - net margin = (price − {@link polarFeeCents}(price) − cost) / (price −
 *   that fee), after Polar's worst-case fee on one invoice;
||||||| a627ddc0
 * - net margin = (price × (1 − POLAR_FEE.pct) − POLAR_FEE.fixedCents − cost)
 *   / that same net price, after Polar's fee on a monthly invoice;
=======
 * - net margin = (price × (1 − POLAR_FEE.pct) − POLAR_FEE.fixedCents − cost)
 *   / that same net price, after Polar's fee on a monthly invoice;
 * - cap margin = (price − every fee of a sale in the worst case − cost at
 *   the spot EUR→USD rate × the card FX markup) / price: the profit share
 *   of a monthly cap ({@link capMargin}, {@link WORST_CASE_SALE_FEES});
>>>>>>> origin/merge/alchemy-1210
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
 * Every cost of one monthly sale in the worst case (pricing v3; Polar's
 * fee and payout docs, read 2026-12-10):
 * - Polar Starter 5% + 50¢ per payment, plus 1.5% for a non-US card
 *   (assumed for every card);
 * - Polar takes its percentage from the total including tax, so it is
 *   grossed up by the highest EU VAT, 27% (Hungary). Prices are always
 *   tax-exclusive (`POLAR_TAX_BEHAVIOR`), so VAT itself is added on top;
 * - payouts and currency conversion about 1.5% (the fixed $2 per active
 *   month and 25¢ per payout are covered by the $3 account minimum);
 * - a 1% reserve for refunds (Polar keeps its fee) and disputes ($15 each);
 * - the Hetzner bill is in EUR, paid by card: server costs × 1.02.
 *
 * Those come to 10.755% of the price, rounded up to 10.8% here.
 */
export const WORST_CASE_SALE_FEES = {
	components: {
		disputeRefundReservePct: 0.01,
		nonUsCardPct: 0.015,
		payoutFxPct: 0.015,
		polarPct: 0.05,
		vatGrossUp: 1.27,
	},
	costMarkup: 1.02,
	fixedCents: 50,
	pct: 0.108,
} as const;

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
<<<<<<< origin/port/regions-1210
 * Offline snapshots of Hetzner's prices per price zone, derived from
 * `HETZNER_OFFERS` (Hetzner's API on `HETZNER_PRICES_AS_OF`, the most
 * expensive location of each zone, net EUR × {@link EUR_TO_USD_BUFFERED}).
 * They include Hetzner's 2026 price rises.
 * IPv4 and Volume prices are the same in every location. Re-check with
 * the script before creating Polar prices.
||||||| a627ddc0
 * Snapshots of Hetzner's `GET /v1/pricing` on 2026-11-28 (net EUR prices
 * × {@link EUR_TO_USD_BUFFERED}; the ECB rate that day was 1.0957), per
 * price zone, the most expensive location of the zone. They include
 * Hetzner's 2026 price rises. IPv4 and Volume prices are the same in every
 * location. Zones without a snapshot sell no current plan (the US only
 * has the first CPX generation). Re-check with the script before creating
 * Polar prices.
 *
 * | type  | Helsinki | Nuremberg, Falkenstein | Singapore | (EUR / month)
 * | cpx22 | 16.49    | 19.49                  | 26.49     |
 * | cpx32 | 29.99    | 35.49                  | 48.99     |
 * | cpx42 | 58.99    | 69.49                  | 93.49     |
 * | cpx62 | 110.49   | 129.99                 | 171.99    |
=======
 * Snapshots of Hetzner's `GET /v1/pricing` (net EUR prices ×
 * {@link EUR_TO_USD_BUFFERED}), per price zone, the most expensive
 * location new servers of the zone are placed in: Helsinki for Europe
 * (2026-12-02, pricing v3), Singapore (2026-11-28). They include Hetzner's
 * 2026 price rises. IPv4 and Volume prices are the same in every location.
 * Zones without a snapshot sell no current plan (the US only has the
 * first CPX generation). Re-check with the script before creating Polar
 * prices.
 *
 * | type  | Helsinki      | Nuremberg, Falkenstein | Singapore     | (EUR month / hour)
 * | cpx22 | 16.49 / 0.0264  | 19.49 / 0.0312       | 26.49 / 0.0425  |
 * | cpx32 | 29.99 / 0.0481  | 35.49 / 0.0569       | 48.99 / 0.0785  |
 * | cpx42 | 58.99 / 0.0945  | 69.49 / 0.1114       | 93.49 / 0.1498  |
 * | cpx62 | 110.49 / 0.1771 | 129.99 / 0.2083      | 171.99 / 0.2756 |
 * | ccx23 | 72.99 / 0.1170  | 85.99 / 0.1378       | 108.49 / 0.1739 |
 * | ccx33 | 117.49 / 0.1883 | 138.49 / 0.2219      | 174.49 / 0.2796 |
>>>>>>> origin/merge/alchemy-1210
 */
<<<<<<< origin/port/regions-1210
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
||||||| a627ddc0
export const COST_ASSUMPTIONS_BY_ZONE: Partial<
	Record<PriceZoneId, CostAssumptions>
> = {
	eu: {
		asOf: "2026-11-28",
		floatingIpv4MonthlyCents: 357,
		primaryIpv4MonthlyCents: 59.5,
		serverTypes: {
			ccx23: { hourlyCents: 16.3982, monthlyCents: 10_232.81 },
			ccx33: { hourlyCents: 26.4061, monthlyCents: 16_480.31 },
			cpx22: { hourlyCents: 3.7128, monthlyCents: 2319.31 },
			cpx32: { hourlyCents: 6.7711, monthlyCents: 4223.31 },
			cpx42: { hourlyCents: 13.2566, monthlyCents: 8269.31 },
			cpx62: { hourlyCents: 24.7877, monthlyCents: 15_468.81 },
		},
=======
export const COST_ASSUMPTIONS_BY_ZONE: Partial<
	Record<PriceZoneId, CostAssumptions>
> = {
	eu: {
		asOf: "2026-12-02",
		floatingIpv4MonthlyCents: 357,
		primaryIpv4MonthlyCents: 59.5,
		serverTypes: {
			ccx23: { hourlyCents: 13.923, monthlyCents: 8685.81 },
			ccx33: { hourlyCents: 22.4077, monthlyCents: 13_981.31 },
			cpx22: { hourlyCents: 3.1416, monthlyCents: 1962.31 },
			cpx32: { hourlyCents: 5.7239, monthlyCents: 3568.81 },
			cpx42: { hourlyCents: 11.2455, monthlyCents: 7019.81 },
			cpx62: { hourlyCents: 21.0749, monthlyCents: 13_148.31 },
		},
>>>>>>> origin/merge/alchemy-1210
		source: "snapshot",
<<<<<<< origin/port/regions-1210
		volumeGbMonthlyCents: cents(HETZNER_VOLUME_GB_MONTHLY_EUR),
	};
||||||| a627ddc0
		volumeGbMonthlyCents: 6.8068,
	},
	sin: {
		asOf: "2026-11-28",
		floatingIpv4MonthlyCents: 357,
		primaryIpv4MonthlyCents: 59.5,
		serverTypes: {
			ccx23: { hourlyCents: 20.6941, monthlyCents: 12_910.31 },
			ccx33: { hourlyCents: 33.2724, monthlyCents: 20_764.31 },
			cpx22: { hourlyCents: 5.0575, monthlyCents: 3152.31 },
			cpx32: { hourlyCents: 9.3415, monthlyCents: 5829.81 },
			cpx42: { hourlyCents: 17.8262, monthlyCents: 11_125.31 },
			cpx62: { hourlyCents: 32.7964, monthlyCents: 20_466.81 },
		},
		source: "snapshot",
		volumeGbMonthlyCents: 6.8068,
	},
};

const EU_COST_SNAPSHOT = COST_ASSUMPTIONS_BY_ZONE.eu;
if (!EU_COST_SNAPSHOT) {
	throw new Error("COST_ASSUMPTIONS_BY_ZONE has no Europe snapshot");
=======
		spotFactor: SNAPSHOT_SPOT_FACTOR,
		volumeGbMonthlyCents: 6.8068,
	},
	sin: {
		asOf: "2026-11-28",
		floatingIpv4MonthlyCents: 357,
		primaryIpv4MonthlyCents: 59.5,
		serverTypes: {
			ccx23: { hourlyCents: 20.6941, monthlyCents: 12_910.31 },
			ccx33: { hourlyCents: 33.2724, monthlyCents: 20_764.31 },
			cpx22: { hourlyCents: 5.0575, monthlyCents: 3152.31 },
			cpx32: { hourlyCents: 9.3415, monthlyCents: 5829.81 },
			cpx42: { hourlyCents: 17.8262, monthlyCents: 11_125.31 },
			cpx62: { hourlyCents: 32.7964, monthlyCents: 20_466.81 },
		},
		source: "snapshot",
		spotFactor: SNAPSHOT_SPOT_FACTOR,
		volumeGbMonthlyCents: 6.8068,
	},
};

const EU_COST_SNAPSHOT = COST_ASSUMPTIONS_BY_ZONE.eu;
if (!EU_COST_SNAPSHOT) {
	throw new Error("COST_ASSUMPTIONS_BY_ZONE has no Europe snapshot");
>>>>>>> origin/merge/alchemy-1210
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
<<<<<<< origin/port/regions-1210
 * Price zones with at least one sellable plan (every zone today), i.e.
 * the zones whose prices the margin gate must hold in.
||||||| a627ddc0
 * Price zones with at least one sellable plan (Europe and Singapore
 * today), i.e. the zones whose prices the margin gate must hold in.
=======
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
>>>>>>> origin/merge/alchemy-1210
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

/** The fee share of a price that {@link WORST_CASE_SALE_FEES} components add up to. */
export function worstCaseFeePct(
	components: typeof WORST_CASE_SALE_FEES.components = WORST_CASE_SALE_FEES.components
): number {
	return (
		(components.polarPct + components.nonUsCardPct) * components.vatGrossUp +
		components.payoutFxPct +
		components.disputeRefundReservePct
	);
}

/** Every fee of one sale of `priceCents` in the worst case ({@link WORST_CASE_SALE_FEES}). */
export function saleFeeCents(priceCents: number): number {
	return (
		priceCents * WORST_CASE_SALE_FEES.pct + WORST_CASE_SALE_FEES.fixedCents
	);
}

/**
 * Pricing v3: the profit share of a monthly cap in the worst case,
 * (price − {@link saleFeeCents} − cost × the card FX markup) / price, with
 * the cost at the spot EUR→USD rate. Below 0 a sale loses money;
 * −Infinity for a non-positive price.
 */
export function capMargin(priceCents: number, spotCostCents: number): number {
	return priceCents > 0
		? (priceCents -
				saleFeeCents(priceCents) -
				spotCostCents * WORST_CASE_SALE_FEES.costMarkup) /
				priceCents
		: Number.NEGATIVE_INFINITY;
}

/** The lowest price whose {@link capMargin} on `spotCostCents` is `margin`. */
export function capPriceFor(spotCostCents: number, margin: number): number {
	return (
		(spotCostCents * WORST_CASE_SALE_FEES.costMarkup +
			WORST_CASE_SALE_FEES.fixedCents) /
		(1 - WORST_CASE_SALE_FEES.pct - margin)
	);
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
<<<<<<< origin/port/regions-1210
 * The offline gate over every zone with a sellable plan, against
 * {@link COST_ASSUMPTIONS_BY_ZONE} (one snapshot per zone, built from the
 * Hetzner offer table, so a zone cannot be sold unchecked).
||||||| a627ddc0
 * The offline gate over every zone with a sellable plan, against
 * {@link COST_ASSUMPTIONS_BY_ZONE}. Throws when such a zone has no
 * snapshot, so a new zone cannot be sold unchecked.
=======
 * The offline gate over every zone that sells ({@link sellableZones}),
 * against {@link COST_ASSUMPTIONS_BY_ZONE}. Throws when such a zone has no
 * snapshot, so a new zone cannot be sold unchecked.
>>>>>>> origin/merge/alchemy-1210
 */
export function snapshotZoneEconomics(
	minimum: number = MIN_SELLABLE_MARGIN,
	plans: readonly Plan[] = PLAN_LIST,
	capMinimum: number = MIN_MONTHLY_CAP_MARGIN
): ZoneEconomics[] {
<<<<<<< origin/port/regions-1210
	return sellableZones(plans).map((zone) =>
		zoneEconomics(zone, COST_ASSUMPTIONS_BY_ZONE[zone.id], minimum, plans)
	);
||||||| a627ddc0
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

/**
 * Convert a live pricing response into {@link CostAssumptions}: net
 * (excl. VAT) prices, the most expensive of `locations` (default: the EU
 * launch locations), converted with `eurToUsd` when the currency is EUR
 * ({@link EUR_TO_USD_BUFFERED} by default; USD prices are taken as is).
 * Throws when a server type used by a plan has no price there. For one
 * price zone, pass the zone's `locations` and `skipPlansElsewhere`.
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
	const plans = options.plans ?? PLAN_LIST;
	const serverTypes: Record<string, ServerTypeCost> = {};
	for (const plan of plans) {
		const type = pricing.server_types.find(
			(candidate) => candidate.name === plan.hetznerServerType
		);
		const planLocations = locations.filter((location) =>
			plan.locations.includes(location as LocationId)
		);
		if (planLocations.length === 0 && options.skipPlansElsewhere) {
			continue;
		}
		const where = planLocations.length > 0 ? planLocations : plan.locations;
		const hourly = type
			? maxPrice(
					type.prices,
					where,
					(price) => price.price_hourly?.net ?? null,
					rate
				)
			: null;
		const monthly = type
			? maxPrice(type.prices, where, (price) => price.price_monthly.net, rate)
			: null;
		if (hourly === null || monthly === null) {
			throw new Error(
				`Hetzner pricing has no ${plan.hetznerServerType} price in ${where.join(", ")}`
			);
		}
		serverTypes[plan.hetznerServerType] = {
			hourlyCents: hourly,
			monthlyCents: monthly,
		};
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
=======
	return sellableZones(plans).map((zone) => {
		const assumptions = COST_ASSUMPTIONS_BY_ZONE[zone.id];
		if (!assumptions) {
			throw new Error(`No cost snapshot for price zone "${zone.id}"`);
		}
		return zoneEconomics(zone, assumptions, minimum, plans, capMinimum);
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

/**
 * Convert a live pricing response into {@link CostAssumptions}: net
 * (excl. VAT) prices, the most expensive of `locations` (default: the
 * launch locations), converted with `eurToUsd` when the currency is EUR
 * ({@link EUR_TO_USD_BUFFERED} by default; USD prices are taken as is).
 * `spotEurToUsd` (the ECB rate) sets the spot factor the monthly caps are
 * checked at; without it the caps are checked at `eurToUsd`. Throws when a
 * server type used by a plan has no price there. For one price zone, pass
 * {@link zoneCostLocations} and `skipPlansElsewhere`.
 */
export function costAssumptionsFromPricing(
	response: HetznerPricingResponse,
	options: {
		asOf: string;
		eurToUsd?: number;
		locations?: readonly LocationId[];
		plans?: readonly Plan[];
		spotEurToUsd?: number;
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
	const locations: readonly string[] = options.locations ?? LAUNCH_LOCATIONS;
	const plans = options.plans ?? PLAN_LIST;
	const serverTypes: Record<string, ServerTypeCost> = {};
	for (const plan of plans) {
		const type = pricing.server_types.find(
			(candidate) => candidate.name === plan.hetznerServerType
		);
		const planLocations = locations.filter((location) =>
			plan.locations.includes(location as LocationId)
		);
		if (planLocations.length === 0 && options.skipPlansElsewhere) {
			continue;
		}
		const where = planLocations.length > 0 ? planLocations : plan.locations;
		const hourly = type
			? maxPrice(
					type.prices,
					where,
					(price) => price.price_hourly?.net ?? null,
					rate
				)
			: null;
		const monthly = type
			? maxPrice(type.prices, where, (price) => price.price_monthly.net, rate)
			: null;
		if (hourly === null || monthly === null) {
			throw new Error(
				`Hetzner pricing has no ${plan.hetznerServerType} price in ${where.join(", ")}`
			);
		}
		serverTypes[plan.hetznerServerType] = {
			hourlyCents: hourly,
			monthlyCents: monthly,
		};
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
		spotFactor:
			currency === "USD" ? 1 : (options.spotEurToUsd ?? rate) / rate,
		volumeGbMonthlyCents: toUsdCents(
			pricing.volume.price_per_gb_month.net,
			rate
		),
	};
>>>>>>> origin/merge/alchemy-1210
}
