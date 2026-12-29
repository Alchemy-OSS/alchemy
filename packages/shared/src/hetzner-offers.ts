import {
	BASE_PRICE_ZONE,
	LAUNCH_LOCATIONS,
	type LocationId,
	type PriceZoneId,
	priceZoneOf,
} from "./locations";
import { isFlatPricePlan, type PlanId } from "./plan-ids";
import type { Plan } from "./plans";
import { V9_PLAN_OFFERS } from "./plans-v9";

/**
 * What Hetzner sells for each plan in each price zone: the server type,
 * its price, its specs and its included traffic. The single source of
 * every per-location fact (server type, specs, traffic, price ratio).
 *
 * Source: Hetzner Cloud API (`GET /v1/pricing`, `GET /v1/server_types`)
 * read with the owner's token on 2026-12-02, written up in the shared
 * pricing notes as `alchemy-pricing/hetzner-api-prices-2026-12-02.md`.
 * EUR, excluding VAT, server only; the primary IPv4 is
 * {@link HETZNER_IPV4_MONTHLY_EUR} more in every location. Europe is
 * Nuremberg and Falkenstein; Helsinki sells the same server types for
 * less ({@link HETZNER_LOCATION_PRICES}) and is, since pricing v3, the
 * only EU location new servers are placed in. Europe stays one price zone.
 * The US does not sell the current CPX
 * generation, only the first one (cpx21 ... cpx51), whose sizes differ:
 * the 4 GB server has 3 vCPU and the two largest have smaller local
 * disks (game data lives on the Volume, the same size everywhere).
 * Included traffic is Hetzner's `included_traffic` in TB as Hetzner
 * counts them (2^40 bytes).
 */

export interface HetznerOffer {
	/** Local NVMe disk of the server type, GB. */
	diskGb: number;
	/** Server price per hour, EUR excluding VAT (no IPv4). */
	hourlyEur: number;
	/** Outgoing traffic included per month, TB; more costs {@link HETZNER_TRAFFIC_OVERAGE_EUR_PER_TB}. */
	includedTrafficTb: number;
	/** Server price per month (Hetzner's cap), EUR excluding VAT (no IPv4). */
	monthlyEur: number;
	/** Hetzner server type created for the plan here. */
	serverType: string;
	vcpu: number;
}

/** Date of the Hetzner prices in {@link HETZNER_OFFERS}. */
export const HETZNER_PRICES_AS_OF = "2026-12-02";

/** Primary IPv4 per month, EUR (same in every location). */
export const HETZNER_IPV4_MONTHLY_EUR = 0.5;

/** Volume storage per GB-month, EUR (same in every location). */
export const HETZNER_VOLUME_GB_MONTHLY_EUR = 0.0572;

/**
 * Issue #100: the Volume a plan gets in a Hetzner location when it is
 * smaller than the plan's `volumeGb`. The plans were raised for Azure
 * (Standard SSD); at Hetzner's Volume price these three plans would fall
 * below the unit economics gate (`economics.ts`), so in a Hetzner location
 * they keep the sizes their prices cover. Read with `planVolumeGbIn`.
 */
export const HETZNER_PLAN_VOLUME_GB: Readonly<Partial<Record<PlanId, number>>> =
	{ blaze: 80, ember: 30, spark: 15 };

/** The Volume a plan gets (and Hetzner bills) in a Hetzner location, GB. */
export function hetznerVolumeGb(plan: Pick<Plan, "id" | "volumeGb">): number {
	return HETZNER_PLAN_VOLUME_GB[plan.id] ?? plan.volumeGb;
}

/** Floating IPv4 per month, EUR (same in every location). */
export const HETZNER_FLOATING_IPV4_MONTHLY_EUR = 3;

/** Traffic beyond the included amount, EUR per TB, per price zone. */
export const HETZNER_TRAFFIC_OVERAGE_EUR_PER_TB: Record<PriceZoneId, number> = {
	eu: 1,
	sin: 7.4,
	us: 1,
};

const offer = (
	serverType: string,
	monthlyEur: number,
	hourlyEur: number,
	specs: Pick<HetznerOffer, "diskGb" | "includedTrafficTb" | "vcpu">
): HetznerOffer => ({ ...specs, hourlyEur, monthlyEur, serverType });

/**
 * Plan × price zone → Hetzner offer (see the module comment for the
 * source). The v9 plans run on other machines (`./plans-v9`).
 */
export const HETZNER_OFFERS: Record<
	PlanId,
	Record<PriceZoneId, HetznerOffer>
> = {
	...V9_PLAN_OFFERS,
	blaze: {
		eu: offer("cpx42", 69.49, 0.1114, {
			diskGb: 320,
			includedTrafficTb: 20,
			vcpu: 8,
		}),
		sin: offer("cpx42", 93.49, 0.1498, {
			diskGb: 320,
			includedTrafficTb: 3,
			vcpu: 8,
		}),
		us: offer("cpx41", 120.49, 0.1931, {
			diskGb: 240,
			includedTrafficTb: 4,
			vcpu: 8,
		}),
	},
	colossus: {
		eu: offer("cpx62", 129.99, 0.2083, {
			diskGb: 640,
			includedTrafficTb: 20,
			vcpu: 16,
		}),
		sin: offer("cpx62", 171.99, 0.2756, {
			diskGb: 640,
			includedTrafficTb: 5,
			vcpu: 16,
		}),
		us: offer("cpx51", 237.99, 0.3814, {
			diskGb: 360,
			includedTrafficTb: 5,
			vcpu: 16,
		}),
	},
	ember: {
		eu: offer("cpx32", 35.49, 0.0569, {
			diskGb: 160,
			includedTrafficTb: 20,
			vcpu: 4,
		}),
		sin: offer("cpx32", 48.99, 0.0785, {
			diskGb: 160,
			includedTrafficTb: 2,
			vcpu: 4,
		}),
		us: offer("cpx31", 62.49, 0.1001, {
			diskGb: 160,
			includedTrafficTb: 3,
			vcpu: 4,
		}),
	},
	inferno: {
		eu: offer("ccx23", 85.99, 0.1378, {
			diskGb: 160,
			includedTrafficTb: 20,
			vcpu: 4,
		}),
		sin: offer("ccx23", 108.49, 0.1739, {
			diskGb: 160,
			includedTrafficTb: 2,
			vcpu: 4,
		}),
		us: offer("ccx23", 87.49, 0.1402, {
			diskGb: 160,
			includedTrafficTb: 2,
			vcpu: 4,
		}),
	},
	spark: {
		eu: offer("cpx22", 19.49, 0.0312, {
			diskGb: 80,
			includedTrafficTb: 20,
			vcpu: 2,
		}),
		sin: offer("cpx22", 26.49, 0.0425, {
			diskGb: 80,
			includedTrafficTb: 1,
			vcpu: 2,
		}),
		us: offer("cpx21", 31.99, 0.0513, {
			diskGb: 80,
			includedTrafficTb: 2,
			vcpu: 3,
		}),
	},
	titan: {
		eu: offer("ccx33", 138.49, 0.2219, {
			diskGb: 240,
			includedTrafficTb: 30,
			vcpu: 8,
		}),
		sin: offer("ccx33", 174.49, 0.2796, {
			diskGb: 240,
			includedTrafficTb: 3,
			vcpu: 8,
		}),
		us: offer("ccx33", 140.99, 0.2259, {
			diskGb: 240,
			includedTrafficTb: 3,
			vcpu: 8,
		}),
	},
};

/** The Hetzner offer of a plan in a price zone. */
export function planOfferInZone(
	plan: Pick<Plan, "id">,
	zone: PriceZoneId
): HetznerOffer {
	return HETZNER_OFFERS[plan.id][zone];
}

/**
 * Locations whose server prices differ from their price zone's offer, per
 * plan (EUR excluding VAT, Hetzner's API on {@link HETZNER_PRICES_AS_OF}).
 * Helsinki is about 15% cheaper than Nuremberg and Falkenstein; the
 * Europe monthly caps are costed on it since pricing v3.
 */
export const HETZNER_LOCATION_PRICES: Partial<
	Record<
		LocationId,
		Partial<Record<PlanId, Pick<HetznerOffer, "hourlyEur" | "monthlyEur">>>
	>
> = {
	hel1: {
		blaze: { hourlyEur: 0.0945, monthlyEur: 58.99 },
		colossus: { hourlyEur: 0.1771, monthlyEur: 110.49 },
		ember: { hourlyEur: 0.0481, monthlyEur: 29.99 },
		inferno: { hourlyEur: 0.117, monthlyEur: 72.99 },
		spark: { hourlyEur: 0.0264, monthlyEur: 16.49 },
		titan: { hourlyEur: 0.1883, monthlyEur: 117.49 },
	},
};

/** The Hetzner offer of a plan in a location (its zone's, at the location's own price). */
export function planOfferIn(
	plan: Pick<Plan, "id">,
	location: LocationId
): HetznerOffer {
	const zoneOffer = planOfferInZone(plan, priceZoneOf(location).id);
	const prices = HETZNER_LOCATION_PRICES[location]?.[plan.id];
	return prices ? { ...zoneOffer, ...prices } : zoneOffer;
}

/**
 * The Hetzner server type to create, stock-check and cost for a plan in a
 * location (US: the first CPX generation). Every server create, resize,
 * stock check and margin check goes through this, never
 * `plan.hetznerServerType` (which is the Europe type).
 */
export function planServerTypeIn(
	plan: Pick<Plan, "id">,
	location: LocationId
): string {
	return planOfferIn(plan, location).serverType;
}

/**
 * The Europe base price a zone price scales from: the monthly cap
 * (`priceMonthlyCents`, costed on Helsinki since pricing v3) or the
 * running hourly rate (`priceHourlyCents`, still the v2 rate costed on
 * Nuremberg and Falkenstein).
 */
export type ScaledPriceField = "priceHourlyCents" | "priceMonthlyCents";

/**
 * Factor on a plan's Europe base price in a price zone: Hetzner's own
 * price ratio for the plan's server there against the Europe location
 * that base price is costed on, exact (1 in Europe). The monthly cap
 * scales with the zone's monthly server price over the most expensive
 * launch location's (Helsinki, `LAUNCH_LOCATIONS`); the hourly rate with
 * the zone's hourly price over the Nuremberg one. Customer prices round
 * up from base × ratio (`planPricesIn` in `location-prices.ts`), so a
 * zone is never sold below Hetzner's ratio and a zone cap keeps at least
 * the Helsinki cap's margin. Always 1 for a plan with one price
 * everywhere (`isFlatPricePlan`).
 */
export function zonePriceRatio(
	plan: Pick<Plan, "id">,
	zone: PriceZoneId,
	field: ScaledPriceField = "priceMonthlyCents"
): number {
	if (zone === BASE_PRICE_ZONE || isFlatPricePlan(plan.id)) {
		return 1;
	}
	const offers = HETZNER_OFFERS[plan.id];
	if (field === "priceHourlyCents") {
		return offers[zone].hourlyEur / offers[BASE_PRICE_ZONE].hourlyEur;
	}
	const launchMonthly = Math.max(
		...LAUNCH_LOCATIONS.map(
			(location) => planOfferIn(plan, location).monthlyEur
		)
	);
	return offers[zone].monthlyEur / launchMonthly;
}

/** {@link zonePriceRatio} of a location's price zone. */
export function locationPriceRatio(
	plan: Pick<Plan, "id">,
	location: LocationId,
	field: ScaledPriceField = "priceMonthlyCents"
): number {
	return zonePriceRatio(plan, priceZoneOf(location).id, field);
}

/** Every server type a plan runs on, across all locations (Europe first). */
export function planServerTypes(plan: Pick<Plan, "id">): string[] {
	return [
		...new Set(
			Object.values(HETZNER_OFFERS[plan.id]).map((entry) => entry.serverType)
		),
	];
}
