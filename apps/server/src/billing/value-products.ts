import type { BillingMode } from "@alchemy/shared/billing-mode";
import { valueOfferFor, valueSoldWith } from "@alchemy/shared/value-tier";

/**
 * Issue #99: the Polar product of a plan's Value offer,
 * `POLAR_PRODUCTS[offer.polarSlug]` (one fixed-price product per Value
 * plan, sold with subscription billing only). Null when the plan has no
 * Value offer, the mode does not sell Value or no product is configured:
 * a Value server is never charged through its plan's own product.
 */
export function valueProductId(
	products: Readonly<Record<string, string>>,
	mode: BillingMode,
	planId: string
): string | null {
	const offer = valueOfferFor(planId);
	return offer && valueSoldWith(mode)
		? (products[offer.polarSlug] ?? null)
		: null;
}
