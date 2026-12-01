import {
	getPlan,
	type LocationId,
	planPricesInZone,
	priceZoneOf,
} from "@alchemy/shared/plans";
import { planProductOf, polarSlugIn } from "@alchemy/shared/polar-catalog";

/**
 * Subscription billing per price zone: a server is paid with the product
 * of its plan in the zone of its location (`POLAR_PRODUCTS[polarSlugIn]`:
 * `spark` in Europe, `spark-sin`, `spark-us`). A server never changes
 * location, so a plan change stays in its zone.
 */

type Products = Readonly<Record<string, string>>;

/** The Polar product id of a plan for a server in `location`, or null. */
export function planProductId(
	products: Products,
	planId: string,
	location: LocationId
): string | null {
	const plan = getPlan(planId);
	return plan ? (products[polarSlugIn(plan, location)] ?? null) : null;
}

/**
 * Whether `productId` is a plan product of the server's own price zone
 * that costs at least as much as the server's plan there (an upgrade made
 * in the customer portal). Another zone's product never pays for it, so a
 * US server cannot be paid with a cheaper Europe product.
 */
export function productPaysForPlan(
	products: Products,
	server: { location: LocationId; planId: string },
	productId: string
): boolean {
	const plan = getPlan(server.planId);
	const paid = planProductOf(products, productId);
	const zone = priceZoneOf(server.location).id;
	return Boolean(
		plan &&
			paid?.zone === zone &&
			planPricesInZone(paid.plan, zone).priceMonthlyCents >=
				planPricesInZone(plan, zone).priceMonthlyCents
	);
}
