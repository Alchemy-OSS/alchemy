import { ogCardResponse } from "@/components/seo/og-card";
import { loadLivePrices } from "@/lib/live-prices";
import { showsHourly } from "@/lib/plans-view";
import { SITE_NAME } from "@/lib/seo/metadata";
import { pricingOgCard } from "@/lib/seo/og";

export const alt = `${SITE_NAME} game server hosting prices: plans and starting price`;
export const size = { height: 630, width: 1200 };
export const contentType = "image/png";
/** Prices and billing words follow the live catalog (see `@/lib/live-prices`). */
export const revalidate = 300;

/** Share card of the pricing page, with the plan count and the lowest price. */
export default async function PricingOpengraphImage() {
	const { billingMode } = await loadLivePrices();
	return ogCardResponse(pricingOgCard(undefined, showsHourly(billingMode)));
}
