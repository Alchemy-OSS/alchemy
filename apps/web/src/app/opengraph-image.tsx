import { TAGLINE } from "@alchemy/shared/github";

import { ogCardResponse } from "@/components/seo/og-card";
import { BRAND } from "@/lib/branding";
import { loadLivePrices } from "@/lib/live-prices";
import { rootOgCard } from "@/lib/seo/og";

export const alt = `${BRAND.name}: ${TAGLINE}`;
export const size = { height: 630, width: 1200 };
export const contentType = "image/png";
/** The "from" price follows the live price book (see `@/lib/live-prices`). */
export const revalidate = 300;

/** Pure-black social card (v5 H9), for every page without a card of its own. */
export default async function OpengraphImage() {
	await loadLivePrices();
	return ogCardResponse(rootOgCard());
}
