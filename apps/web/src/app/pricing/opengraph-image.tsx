import { ogCardResponse } from "@/components/seo/og-card";
import { pricingOgCard } from "@/lib/seo/og";

export const alt =
	"Alchemy game server hosting prices: plans and starting price";
export const size = { height: 630, width: 1200 };
export const contentType = "image/png";

/** Share card of the pricing page, with the plan count and the lowest price. */
export default function PricingOpengraphImage() {
	return ogCardResponse(pricingOgCard());
}
