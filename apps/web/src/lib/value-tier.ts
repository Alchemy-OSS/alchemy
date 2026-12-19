import { getPlan, LOCATIONS, type Plan } from "@alchemy/shared/plans";
import {
	type CapacityTier,
	isValueInStock,
	type ValueOfferDto,
	type ValueStockResponse,
	valuePlanName,
} from "@alchemy/shared/value-tier";

/**
 * The Value tier on the site (issue #99), worked out from the live answer of
 * `GET /api/catalog/value`. A plan and region only get a tier choice where
 * the API sells Value there; without an answer (an older API, or the
 * request failed) nothing is offered and servers are made as before.
 */

type ValueStock = Pick<ValueStockResponse, "offers" | "stock">;

/** The Value offer of a plan in a region; null where Value is not sold there. */
export function valueOfferHere(
	stock: ValueStock | null | undefined,
	planId: string | null,
	location: string | null
): ValueOfferDto | null {
	if (!(stock && planId && location)) {
		return null;
	}
	const sold = stock.stock.some(
		(entry) => entry.planId === planId && entry.location === location
	);
	return sold
		? (stock.offers.find((offer) => offer.planId === planId) ?? null)
		: null;
}

/**
 * The tier preselected for a plan and region: Value while it is in stock,
 * Performance when Value is sold there but not in stock right now, and
 * null (no tier choice) where Value is not sold.
 */
export function defaultTier(
	stock: ValueStock | null | undefined,
	planId: string | null,
	location: string | null
): CapacityTier | null {
	if (!valueOfferHere(stock, planId, location)) {
		return null;
	}
	return isValueInStock(stock, planId ?? "", location ?? "")
		? "value"
		: "performance";
}

/**
 * The tier a draft deploys on: a pick of Performance stays, Value only
 * while it is in stock, and the default otherwise.
 */
export function chosenTier(
	choice: CapacityTier | undefined,
	stock: ValueStock | null | undefined,
	planId: string | null,
	location: string | null
): CapacityTier | null {
	const fallback = defaultTier(stock, planId, location);
	return fallback !== null && choice === "performance"
		? "performance"
		: fallback;
}

/** The plan as sold on its tier: Value's name, price and vCPU, else the plan. */
export function tierPlan(
	plan: Plan | undefined,
	tier: CapacityTier | null,
	offer: Pick<ValueOfferDto, "priceMonthlyCents" | "vcpu"> | null
): Plan | undefined {
	if (!(plan && offer && tier === "value")) {
		return plan;
	}
	return {
		...plan,
		name: valuePlanName(plan),
		priceMonthlyCents: offer.priceMonthlyCents,
		vcpu: offer.vcpu,
	};
}

/** A Value offer on sale with its plan and the cities that sell it. */
export interface ValueCard {
	cities: string[];
	offer: ValueOfferDto;
	plan: Plan;
}

/**
 * The Value offers on sale in at least one region, cheapest first, for the
 * pricing page.
 */
export function valueCards(stock: ValueStock): ValueCard[] {
	return stock.offers
		.flatMap((offer) => {
			const plan = getPlan(offer.planId);
			const cities = stock.stock
				.filter((entry) => entry.planId === offer.planId)
				.map((entry) => LOCATIONS[entry.location].city);
			return plan && cities.length > 0
				? [{ cities: [...new Set(cities)], offer, plan }]
				: [];
		})
		.sort((a, b) => a.offer.priceMonthlyCents - b.offer.priceMonthlyCents);
}
