import { ADDONS, type AddonId } from "../addons";
import {
	COST_ASSUMPTIONS_BY_ZONE,
	type CostAssumptions,
	grossMargin,
	HOURS_PER_MONTH,
	MIN_SELLABLE_MARGIN,
	type PlanCosts,
	planCosts,
	sellableZones,
	type ZoneEconomics,
	zoneEconomics,
} from "../economics";
import {
	costAssumptionsFromPricing,
	type HetznerPricingResponse,
} from "../hetzner-pricing";
import { PLAN_LIST, type Plan, type PriceZoneId } from "../plans";
import {
	type AddonPriceField,
	bookAddonPrices,
	bookPlanPrices,
	type PlanPriceField,
	PRICE_FIELD_LIST,
	type PriceBook,
} from "../price-book";

/**
 * Price watch items: every price we sell, each with its Hetzner cost and
 * gross margin, built from the unit economics core (`zoneEconomics`,
 * `planCosts`, `grossMargin`). A plan has one item per price field per
 * sellable price zone (at the zone's prices, against the zone's most
 * expensive location); an add-on with a Hetzner cost line has one item per
 * price field, against its highest cost of any sellable zone.
 */

export interface PriceItem {
	costCents: number;
	field: PlanPriceField | AddonPriceField;
	/** Plan or add-on id. */
	id: string;
	/** Stable key, e.g. `plan:spark:eu:priceMonthlyCents`. */
	key: string;
	kind: "plan" | "addon";
	/** Gross margin, (price − cost) / price. */
	margin: number;
	/** The price customers pay for it (the zone price for a plan). */
	priceCents: number;
	/** Retired plans are reported but never paused or repriced. */
	sellable: boolean;
	/** The unit sales are paused by (`plan:spark:eu`, `addon:static-ip`). */
	unit: string;
	/** Price zone of a plan item; null for an add-on. */
	zone: PriceZoneId | null;
}

/** Cost of each plan price field from the plan's costs (running all month). */
const PLAN_FIELD_COSTS = {
	priceHibernatedHourlyCents: (costs) => costs.hibernatedHourlyCents,
	priceHourlyCents: (costs) => costs.runningHourlyCents,
	priceMonthlyCents: (costs) => costs.monthlyCents,
} satisfies Record<PlanPriceField, (costs: PlanCosts) => number>;

/** Cost of each add-on price field from the add-on's monthly cost. */
const ADDON_FIELD_COSTS = {
	priceHourlyCents: (monthly) => monthly / HOURS_PER_MONTH,
	priceMonthlyCents: (monthly) => monthly,
} satisfies Record<AddonPriceField, (monthlyCents: number) => number>;

/**
 * The Hetzner cost line of each add-on that has one, per month. Add-ons
 * without an entry cost us nothing at Hetzner and are not watched.
 */
export const ADDON_HETZNER_COSTS: Partial<
	Record<AddonId, (assumptions: CostAssumptions) => number>
> = {
	"static-ip": (assumptions) => assumptions.floatingIpv4MonthlyCents,
};

export const planUnit = (planId: string, zone: PriceZoneId): string =>
	`plan:${planId}:${zone}`;
export const addonUnit = (addonId: string): string => `addon:${addonId}`;

/** Every plan at a book's prices (the Europe base). */
export function bookPlans(book: PriceBook): Plan[] {
	return PLAN_LIST.map((plan) => ({
		...plan,
		...bookPlanPrices(book, plan.id),
	}));
}

/**
 * The margin gate per sellable price zone for one live `GET /v1/pricing`
 * (the zone's plans at the book's prices, against the zone's most
 * expensive location). Shared by the price watch job and
 * `scripts/check-unit-economics.ts`, so both always agree.
 */
export function pricingZoneEconomics(
	response: HetznerPricingResponse,
	options: {
		asOf: string;
		book: PriceBook;
		eurToUsd: number;
		minimum?: number;
	}
): ZoneEconomics[] {
	const plans = bookPlans(options.book);
	return sellableZones(plans).map((zone) =>
		zoneEconomics(
			zone,
			costAssumptionsFromPricing(response, {
				asOf: options.asOf,
				eurToUsd: options.eurToUsd,
				locations: zone.locations,
				plans,
				skipPlansElsewhere: true,
			}),
			options.minimum ?? MIN_SELLABLE_MARGIN,
			plans
		)
	);
}

const CENT_FIELDS = [
	"floatingIpv4MonthlyCents",
	"primaryIpv4MonthlyCents",
	"volumeGbMonthlyCents",
] as const;

/** Cost assumptions with every amount times `factor` (an FX change). */
export function scaleAssumptions(
	assumptions: CostAssumptions,
	factor: number
): CostAssumptions {
	const scaled: CostAssumptions = {
		...assumptions,
		serverTypes: Object.fromEntries(
			Object.entries(assumptions.serverTypes).map(([name, cost]) => [
				name,
				{
					hourlyCents: cost.hourlyCents * factor,
					monthlyCents: cost.monthlyCents * factor,
				},
			])
		),
	};
	for (const field of CENT_FIELDS) {
		scaled[field] = assumptions[field] * factor;
	}
	return scaled;
}

/**
 * The offline gate per sellable zone at a book's prices, against the
 * committed snapshots (`COST_ASSUMPTIONS_BY_ZONE`, converted at
 * `EUR_TO_USD_BUFFERED`) times `fxFactor` (the rate in use / that rate).
 * Zones without a snapshot are skipped (they have no items).
 */
export function snapshotZoneEconomicsFor(
	book: PriceBook,
	fxFactor = 1
): ZoneEconomics[] {
	const plans = bookPlans(book);
	return sellableZones(plans).flatMap((zone) => {
		const assumptions = COST_ASSUMPTIONS_BY_ZONE[zone.id];
		return assumptions
			? [
					zoneEconomics(
						zone,
						scaleAssumptions(assumptions, fxFactor),
						MIN_SELLABLE_MARGIN,
						plans
					),
				]
			: [];
	});
}

function planItems(zone: ZoneEconomics): PriceItem[] {
	return zone.plans.flatMap((plan) => {
		const costs = planCosts(plan, zone.assumptions);
		return PRICE_FIELD_LIST.plan.map((field) => {
			const costCents = PLAN_FIELD_COSTS[field](costs);
			return {
				costCents,
				field,
				id: plan.id,
				key: `${planUnit(plan.id, zone.zone.id)}:${field}`,
				kind: "plan" as const,
				margin: grossMargin(plan[field], costCents),
				priceCents: plan[field],
				sellable: plan.sellable,
				unit: planUnit(plan.id, zone.zone.id),
				zone: zone.zone.id,
			};
		});
	});
}

function addonItems(zones: ZoneEconomics[], book: PriceBook): PriceItem[] {
	return ADDONS.flatMap((addon) => {
		const cost = ADDON_HETZNER_COSTS[addon.id];
		if (!cost || zones.length === 0) {
			return [];
		}
		const monthly = Math.max(...zones.map((zone) => cost(zone.assumptions)));
		const prices = bookAddonPrices(book, addon.id);
		return PRICE_FIELD_LIST.addon.map((field) => {
			const costCents = ADDON_FIELD_COSTS[field](monthly);
			return {
				costCents,
				field,
				id: addon.id,
				key: `${addonUnit(addon.id)}:${field}`,
				kind: "addon" as const,
				margin: grossMargin(prices[field], costCents),
				priceCents: prices[field],
				sellable: true,
				unit: addonUnit(addon.id),
				zone: null,
			};
		});
	});
}

/** Every item of the zones (built at `book`'s prices) plus the add-ons. */
export function priceItems(
	zones: ZoneEconomics[],
	book: PriceBook
): PriceItem[] {
	return [...zones.flatMap(planItems), ...addonItems(zones, book)];
}
