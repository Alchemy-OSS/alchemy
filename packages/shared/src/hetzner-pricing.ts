import { z } from "zod";

import {
	type CostAssumptions,
	EUR_TO_USD_BUFFERED,
	type ServerTypeCost,
} from "./economics";
import { planServerTypeIn } from "./hetzner-offers";
import { LAUNCH_LOCATIONS, type LocationId } from "./locations";
import { isFlatPricePlan, PLAN_LIST, type Plan } from "./plans";

/**
 * Hetzner's `GET /v1/pricing`: the response schema the cost model reads
 * and its conversion into the {@link CostAssumptions} of the margin gate
 * (`economics.ts`). Used by `scripts/check-unit-economics.ts` and the
 * price watch.
 */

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
 * The net price of one server type, the most expensive of `locations`.
 * Throws when Hetzner does not sell the type there.
 */
function serverTypeCost(
	pricing: HetznerPricingResponse["pricing"],
	name: string,
	locations: readonly LocationId[],
	rate: number
): ServerTypeCost {
	const type = pricing.server_types.find(
		(candidate) => candidate.name === name
	);
	const hourly = type
		? maxPrice(
				type.prices,
				locations,
				(price) => price.price_hourly?.net ?? null,
				rate
			)
		: null;
	const monthly = type
		? maxPrice(type.prices, locations, (price) => price.price_monthly.net, rate)
		: null;
	if (hourly === null || monthly === null) {
		throw new Error(
			`Hetzner pricing has no ${name} price in ${locations.join(", ")}`
		);
	}
	return { hourlyCents: hourly, monthlyCents: monthly };
}

/**
 * Convert a live pricing response into {@link CostAssumptions}: net
 * (excl. VAT) prices, the most expensive of `locations` (default: the
 * launch locations, Helsinki since pricing v3), converted with `eurToUsd`
 * when the currency is EUR ({@link EUR_TO_USD_BUFFERED} by default; USD
 * prices are taken as is). `spotEurToUsd` (the ECB rate) sets the spot
 * factor the monthly caps are checked at; without it the caps are checked
 * at `eurToUsd`. Throws when a server type used by a plan has no price
 * there. For one price zone, pass `zoneCostLocations` (`economics.ts`)
 * and `skipPlansElsewhere`.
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
	// The v9 plans run on other machines than these (`./plan-floors`).
	const plans = (options.plans ?? PLAN_LIST).filter(
		(plan) => !isFlatPricePlan(plan.id)
	);
	const serverTypes: Record<string, ServerTypeCost> = {};
	for (const plan of plans) {
		const planLocations = locations.filter((location) =>
			plan.locations.includes(location as LocationId)
		) as LocationId[];
		if (planLocations.length === 0 && options.skipPlansElsewhere) {
			continue;
		}
		const where = planLocations.length > 0 ? planLocations : plan.locations;
		// The server type differs per location (the US runs older CPX types).
		const byType = new Map<string, LocationId[]>();
		for (const location of where) {
			const name = planServerTypeIn(plan, location);
			byType.set(name, [...(byType.get(name) ?? []), location]);
		}
		for (const [name, typeLocations] of byType) {
			serverTypes[name] = serverTypeCost(pricing, name, typeLocations, rate);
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
		spotFactor: currency === "USD" ? 1 : (options.spotEurToUsd ?? rate) / rate,
		volumeGbMonthlyCents: toUsdCents(
			pricing.volume.price_per_gb_month.net,
			rate
		),
	};
}
