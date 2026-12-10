import type { BillingMode } from "@alchemy/shared/billing-mode";
import {
	planInLocation,
	planZoneSlug,
	zoneLocation,
} from "@alchemy/shared/location-prices";
import {
	getPlan,
	type LocationId,
	PLAN_LIST,
	type Plan,
	PRICE_ZONE_LIST,
	priceZoneOf,
} from "@alchemy/shared/plans";

/** `POLAR_PRODUCTS`: product id by slug. */
type Products = Readonly<Record<string, string>>;

/**
 * `POLAR_PRODUCTS` slug of a plan's product in a location. Subscription
 * billing sells one fixed-price product per plan and price zone
 * (`planZoneSlug`: `spark`, `spark-us`, `spark-sin`); usage billing has
 * one product per plan whose meters price every zone (`polarCatalogFor`).
 */
export function planProductSlug(
	plan: Plan,
	location: LocationId,
	mode: BillingMode
): string {
	return mode === "subscription"
		? planZoneSlug(plan, priceZoneOf(location).id)
		: plan.polarSlug;
}

/** Polar product of a plan in a location (null: none configured). */
export function planProductId(
	products: Products,
	mode: BillingMode,
	planId: string,
	location: LocationId
): string | null {
	const plan = getPlan(planId);
	return plan
		? (products[planProductSlug(plan, location, mode)] ?? null)
		: null;
}

/**
 * Monthly price of the plan product `productId` (null: not a plan
 * product): a subscription product at its zone's price, a usage product
 * (one per plan) at the server's location's price.
 */
export function productMonthlyCents(
	products: Products,
	mode: BillingMode,
	productId: string,
	serverLocation: LocationId
): number | null {
	const locations =
		mode === "subscription"
			? PRICE_ZONE_LIST.map(zoneLocation)
			: [serverLocation];
	for (const plan of PLAN_LIST) {
		for (const location of locations) {
			if (products[planProductSlug(plan, location, mode)] === productId) {
				return planInLocation(plan, location).priceMonthlyCents;
			}
		}
	}
	return null;
}

/**
 * Whether a plan product pays at least the server's plan in its location
 * (an upgrade made in the customer portal; each zone's product at its own
 * price). The Static IP product and unknown products never do.
 */
export function productPaysForPlan(
	products: Products,
	mode: BillingMode,
	productId: string,
	server: { location: LocationId; planId: string }
): boolean {
	const plan = getPlan(server.planId);
	const paid = productMonthlyCents(products, mode, productId, server.location);
	return Boolean(
		plan &&
			paid !== null &&
			paid >= planInLocation(plan, server.location).priceMonthlyCents
	);
}
