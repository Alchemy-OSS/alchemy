import { type LocationId, type PriceZoneId, priceZoneOf } from "./locations";
import type { Plan, PlanId } from "./plans";

/**
 * What Hetzner sells for each plan in each price zone: the server type,
 * its price, its specs and its included traffic. The single source of
 * every per-location fact (server type, specs, traffic, price ratio).
 *
 * Source: Hetzner Cloud API (`GET /v1/pricing`, `GET /v1/server_types`)
 * read by Infra on 2026-11-28, written up in the shared pricing notes as
 * `alchemy-pricing/hetzner-api-prices-2026-11-28.md`, and checked again
 * against the live API on 2026-12-02 (unchanged). EUR, excluding VAT,
 * server only; the primary IPv4 is {@link HETZNER_IPV4_MONTHLY_EUR} more
 * in every location. Europe is Nuremberg and Falkenstein (Helsinki is
 * cheaper, Europe stays one price zone at the Nuremberg cost). The US does
 * not sell the current CPX generation, only the first one (cpx21 ...
 * cpx51), whose sizes differ (the 4 GB server has 3 vCPU, the two largest
 * have smaller disks). Included traffic of the CCX types (retired plans)
 * comes from the same API read (`included_traffic`).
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
export const HETZNER_PRICES_AS_OF = "2026-11-28";

/** Primary IPv4, per month and per hour, EUR (same in every location). */
export const HETZNER_IPV4_MONTHLY_EUR = 0.5;
export const HETZNER_IPV4_HOURLY_EUR = 0.0008;

/** Volume storage per GB-month, EUR (same in every location). */
export const HETZNER_VOLUME_GB_MONTHLY_EUR = 0.0572;

/** Floating IPv4 per month, EUR (same in every location). */
export const HETZNER_FLOATING_IPV4_MONTHLY_EUR = 3;

/**
 * Traffic beyond the included amount, EUR per TB, per price zone.
 * Singapore is the expensive case: it includes only 1 to 5 TB a month
 * (Europe 20 TB) and charges 7.40 EUR per extra TB. Prices do not cover
 * unlimited traffic there: the full-month net profit of Singapore Small
 * covers about 0.45 TB beyond its 1 TB, so it breaks even near 1.45 TB a
 * month (`zone-economics.test.ts` keeps every Singapore plan above
 * 0.4 TB of headroom). A typical game server sends a few hundred GB a
 * month.
 */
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

/** Plan × price zone → Hetzner offer (see the module comment for the source). */
export const HETZNER_OFFERS: Record<
	PlanId,
	Record<PriceZoneId, HetznerOffer>
> = {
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

/** The Hetzner offer of a plan in a location. */
export function planOfferIn(
	plan: Pick<Plan, "id">,
	location: LocationId
): HetznerOffer {
	return HETZNER_OFFERS[plan.id][priceZoneOf(location).id];
}

/**
 * The Hetzner server type to create, stock-check and cost for a plan in a
 * location (US: the first CPX generation). Every server create, stock
 * check and margin check goes through this, never `plan.hetznerServerType`
 * (which is the Europe type).
 */
export function planServerTypeIn(
	plan: Pick<Plan, "id">,
	location: LocationId
): string {
	return planOfferIn(plan, location).serverType;
}

const RATIO_DECIMALS = 2;

/** Round up to `decimals` places, ignoring float noise (1.35 stays 1.35). */
function ceilTo(value: number, decimals: number): number {
	const factor = 10 ** decimals;
	return Math.ceil(Math.round(value * factor * 1e6) / 1e6) / factor;
}

/**
 * Factor on a plan's Europe prices in a location: Hetzner's own price
 * ratio for the plan's server there, (monthly price there + IPv4) /
 * (Nuremberg monthly price + IPv4), rounded up to 2 decimals. 1 in Europe.
 */
export function locationPriceRatio(
	plan: Pick<Plan, "id">,
	location: LocationId
): number {
	const zone = priceZoneOf(location).id;
	if (zone === "eu") {
		return 1;
	}
	const offers = HETZNER_OFFERS[plan.id];
	return ceilTo(
		(offers[zone].monthlyEur + HETZNER_IPV4_MONTHLY_EUR) /
			(offers.eu.monthlyEur + HETZNER_IPV4_MONTHLY_EUR),
		RATIO_DECIMALS
	);
}

/** Every server type a plan runs on, across all locations (Europe first). */
export function planServerTypes(plan: Pick<Plan, "id">): string[] {
	return [
		...new Set(
			Object.values(HETZNER_OFFERS[plan.id]).map((entry) => entry.serverType)
		),
	];
}
