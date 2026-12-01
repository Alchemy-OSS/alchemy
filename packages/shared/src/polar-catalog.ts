/**
 * What Polar must sell, per price zone (`PRICE_ZONES` in `./plans`). Each
 * zone is billed at its own prices (`planPricesInZone`), so:
 *
 * - Subscription billing: one Polar product per plan and zone. Europe
 *   keeps the plain plan slug (`spark`); other zones add the zone
 *   (`spark-sin`, `spark-us`). `POLAR_PRODUCTS` maps each slug to its
 *   product id, and checkout picks the slug of the server's location
 *   ({@link polarSlugIn}).
 * - Usage billing: every `gameserver.runtime` event carries
 *   `metadata.zone`, and Polar has one meter per plan, state and zone
 *   ({@link planUsageMeters}) priced at that zone's hourly rate / 60.
 *
 * Add-ons have one price everywhere: Hetzner charges the same for a
 * Floating IPv4 in every location (pricing sheet 2026-11-28).
 */
import {
	type LocationId,
	PLAN_LIST,
	type Plan,
	type PlanId,
	PRICE_ZONE_LIST,
	type PriceZoneId,
	planPricesInZone,
	pricePerMinuteCents,
	priceZoneOf,
} from "./plans";

/** Suffix of a zone's plan product slugs; Europe keeps the plain slug. */
export const ZONE_SLUG_SUFFIX: Readonly<Record<PriceZoneId, string>> = {
	eu: "",
	sin: "-sin",
	us: "-us",
};

/** The `POLAR_PRODUCTS` key of a plan's product in a price zone. */
export function polarSlugInZone(
	plan: Pick<Plan, "polarSlug">,
	zone: PriceZoneId
): string {
	return `${plan.polarSlug}${ZONE_SLUG_SUFFIX[zone]}`;
}

/** The `POLAR_PRODUCTS` key of a plan's product for a server in `location`. */
export function polarSlugIn(
	plan: Pick<Plan, "polarSlug">,
	location: LocationId
): string {
	return polarSlugInZone(plan, priceZoneOf(location).id);
}

/** The price zones where a plan's server type exists in some location. */
export function planZones(plan: Plan): PriceZoneId[] {
	return PRICE_ZONE_LIST.filter((zone) =>
		zone.locations.some((location) => plan.locations.includes(location))
	).map((zone) => zone.id);
}

export interface PlanProductLine {
	planId: PlanId;
	/** The plan's flat monthly price in that zone, in USD cents. */
	priceMonthlyCents: number;
	/** False for plans kept only for existing servers. */
	sellable: boolean;
	/** The `POLAR_PRODUCTS` key. */
	slug: string;
	zone: PriceZoneId;
}

/** Every plan product to create in Polar: each plan in each zone it runs in. */
export function planProductLines(
	plans: readonly Plan[] = PLAN_LIST
): PlanProductLine[] {
	return plans.flatMap((plan) =>
		planZones(plan).map((zone) => ({
			planId: plan.id,
			priceMonthlyCents: planPricesInZone(plan, zone).priceMonthlyCents,
			sellable: plan.sellable,
			slug: polarSlugInZone(plan, zone),
			zone,
		}))
	);
}

/** The plan meter states (add-ons have their own meters, one price everywhere). */
export const PLAN_METER_STATES = ["running", "hibernated"] as const;
export type PlanMeterState = (typeof PLAN_METER_STATES)[number];

export interface UsageMeterLine {
	/** Polar meter price: USD cents per metered minute. */
	centsPerMinute: number;
	/** The rate per hour, in USD cents. */
	hourlyCents: number;
	/** `metadata.planId` the meter filters on. */
	planId: PlanId;
	/** `metadata.state` the meter filters on. */
	state: PlanMeterState;
	/** `metadata.zone` the meter filters on. */
	zone: PriceZoneId;
}

/**
 * One Polar meter per plan, state and zone (sum of `metadata.minutes`
 * where `metadata.planId`, `metadata.state` and `metadata.zone` match),
 * priced at the zone's rate.
 */
export function planUsageMeters(
	plans: readonly Plan[] = PLAN_LIST
): UsageMeterLine[] {
	return plans.flatMap((plan) =>
		planZones(plan).flatMap((zone) => {
			const prices = planPricesInZone(plan, zone);
			return PLAN_METER_STATES.map((state) => {
				const hourlyCents =
					state === "running"
						? prices.priceHourlyCents
						: prices.priceHibernatedHourlyCents;
				return {
					centsPerMinute: pricePerMinuteCents(hourlyCents),
					hourlyCents,
					planId: plan.id,
					state,
					zone,
				};
			});
		})
	);
}

/**
 * The plan and zone a Polar product id sells (reverse of
 * `POLAR_PRODUCTS`), or null for an add-on or unknown product.
 */
export function planProductOf(
	products: Readonly<Record<string, string>>,
	productId: string,
	plans: readonly Plan[] = PLAN_LIST
): { plan: Plan; zone: PriceZoneId } | null {
	for (const line of planProductLines(plans)) {
		if (products[line.slug] === productId) {
			const plan = plans.find((candidate) => candidate.id === line.planId);
			if (plan) {
				return { plan, zone: line.zone };
			}
		}
	}
	return null;
}
